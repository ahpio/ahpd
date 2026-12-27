/**
 * The connector's account view, on its `main` surface: the number and the business profile Meta serves.
 *
 * Both are read when the connector opens, after each check and every six
 * hours, and kept in memory with the picture. A read never holds the open
 * back, and a failed read is a line in the view, not a broken connector.
 *
 * The view shows Meta's values as they came: the number under `/phone` and
 * the business profile under `/profile`, by Meta's own field names. A field
 * Meta did not send is not in the data, so a client draws it as missing
 * rather than as empty text.
 *
 * The picture is read once per read of the profile, because Meta's CDN URL
 * expires and may not load in another origin. It is kept in memory and served
 * at `whatsapp-picture://<connector id>/<hash>.<ext>`, which the data names: a
 * view holds 64 KiB, and a profile picture is often more. Anyone signed in to
 * the host may read it, as anyone may see it on Meta. The hash changes with
 * the picture, so a client that keeps what it read sees a new one.
 */

import { createHash } from 'node:crypto';
import { reason } from '@ahpd/sdk';
import type { PluginView, ResourceProvider, ViewHandle } from '@ahpd/sdk';
import type { GraphClient } from './graph.js';
import type { WhatsAppConnectorConfig } from './types.js';

/** How often an open connector's profile is read again. */
export const PROFILE_EVERY_MS = 6 * 3_600_000;

/** The largest picture kept and served, in bytes. */
export const PICTURE_MAX_BYTES = 256 * 1024;

/** The scheme each open connector's picture is served at. */
export const PICTURE_SCHEME = 'whatsapp-picture';

/** The picture types a client draws, by the extension the URI ends with. */
const PICTURE_TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp' };

/** A picture read from Meta, and the URI the view names it by. */
export interface Picture {
  uri: string;
  bytes: Uint8Array;
  mime: string;
}

/** The number's own fields the view asks for. */
export const PHONE_FIELDS = 'verified_name,display_phone_number,quality_rating';

/** What the account view's data model holds. */
export interface AccountViewData {
  /** The phone number id the connector serves. */
  phoneNumberId: string;
  /** The WhatsApp Business Account id the connector names. */
  wabaId?: string;
  /** `Reading from Meta`, `Read from Meta` or `Not read from Meta`. */
  status: string;
  /** Meta's answer for the number, as it came. */
  phone?: Record<string, unknown>;
  /** Meta's business profile, as it came, less `profile_picture_url`. */
  profile?: Record<string, unknown>;
  /** The profile's `websites`, one `{ url }` each, for the list the view draws. */
  websites?: { url: unknown }[];
  /** The picture's URI, at `PICTURE_SCHEME`. */
  picture?: string;
  /** Why the picture is not shown, when Meta named one. */
  pictureError?: string;
  /** When the profile was last read, as an ISO time. */
  refreshedAt?: string;
  /** Why the last read failed. */
  error?: string;
}

/** The account view: the picture, the number, the business profile, the ids and the last read. */
export const ACCOUNT_VIEW: PluginView = {
  root: 'root',
  components: {
    root: {
      id: 'root',
      component: 'Column',
      children: [
        'picture', 'verifiedName', 'displayPhone', 'quality', 'sep1',
        'about', 'description', 'address', 'email', 'websitesHeading', 'websites', 'vertical', 'sep2',
        'phoneNumberId', 'wabaId', 'status', 'read', 'error', 'pictureError',
      ],
    },
    picture: { id: 'picture', component: 'Image', url: { path: '/picture' }, variant: 'avatar', label: 'Profile picture' },
    verifiedName: { id: 'verifiedName', component: 'KeyValue', label: 'Verified name', value: { path: '/phone/verified_name' } },
    displayPhone: { id: 'displayPhone', component: 'KeyValue', label: 'Phone number', value: { path: '/phone/display_phone_number' } },
    quality: { id: 'quality', component: 'KeyValue', label: 'Quality rating', value: { path: '/phone/quality_rating' } },
    sep1: { id: 'sep1', component: 'Divider' },
    about: { id: 'about', component: 'KeyValue', label: 'About', value: { path: '/profile/about' } },
    description: { id: 'description', component: 'KeyValue', label: 'Description', value: { path: '/profile/description' } },
    address: { id: 'address', component: 'KeyValue', label: 'Address', value: { path: '/profile/address' } },
    email: { id: 'email', component: 'KeyValue', label: 'Email', value: { path: '/profile/email' } },
    websitesHeading: { id: 'websitesHeading', component: 'Text', text: 'Websites' },
    websites: { id: 'websites', component: 'List', children: { path: '/websites', componentId: 'website' } },
    website: { id: 'website', component: 'Text', text: { path: 'url' } },
    vertical: { id: 'vertical', component: 'KeyValue', label: 'Vertical', value: { path: '/profile/vertical' } },
    sep2: { id: 'sep2', component: 'Divider' },
    phoneNumberId: { id: 'phoneNumberId', component: 'KeyValue', label: 'Phone number id', value: { path: '/phoneNumberId' } },
    wabaId: { id: 'wabaId', component: 'KeyValue', label: 'WABA id', value: { path: '/wabaId' } },
    status: { id: 'status', component: 'KeyValue', label: 'Profile', value: { path: '/status' } },
    read: { id: 'read', component: 'KeyValue', label: 'Last read', child: 'readAt' },
    readAt: { id: 'readAt', component: 'DateTime', value: { path: '/refreshedAt' }, format: 'auto' },
    error: { id: 'error', component: 'Text', text: { path: '/error' } },
    pictureError: { id: 'pictureError', component: 'Text', text: { path: '/pictureError' } },
  },
};

/** A connector's picture with the URI it is served at, or why it is not shown. */
export const pictureOf = (connectorId: string, bytes: Uint8Array, mime: string): { picture: Picture } | { pictureError: string } => {
  const type = mime.split(';')[0]!.trim().toLowerCase();
  const extension = PICTURE_TYPES[type];
  if (extension === undefined) return { pictureError: `The profile picture is ${type || 'of no type'}, which is not a PNG, JPEG, GIF or WebP` };
  if (bytes.byteLength > PICTURE_MAX_BYTES) {
    return { pictureError: `The profile picture is ${String(Math.ceil(bytes.byteLength / 1024))} KiB, more than the ${String(PICTURE_MAX_BYTES / 1024)} KiB the host serves` };
  }
  const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
  return { picture: { uri: `${PICTURE_SCHEME}://${encodeURIComponent(connectorId)}/${hash}.${extension}`, bytes, mime: type } };
};

/** The open connectors' profiles, and the views that show them. */
export interface AccountViews {
  /** Show the view of a connector that opened, before its profile is read. */
  attach(cfg: WhatsAppConnectorConfig, view: ViewHandle | undefined): void;
  /** Forget a connector that closed. */
  detach(connectorId: string): void;
  /** Read one open connector's profile again; asked while a read runs, it reads once more after that one. */
  refresh(connectorId: string): Promise<void>;
  /** Read every open connector's profile again. */
  refreshAll(): void;
  /** What one connector's view shows, for a test. */
  dataOf(connectorId: string): AccountViewData | undefined;
  /** Serves each open connector's picture at `PICTURE_SCHEME`. */
  provider: ResourceProvider;
}

export interface AccountViewsOptions {
  graph: GraphClient;
  /** The open config of a connector. */
  configOf(connectorId: string): WhatsAppConnectorConfig | undefined;
  now: () => number;
  /** Where a failed read is logged. */
  warn(line: string): void;
}

/** One open connector: its config, its view, what the view shows and the read running now. */
interface Entry {
  cfg: WhatsAppConnectorConfig;
  view: ViewHandle | undefined;
  data: AccountViewData;
  reading: Promise<void> | undefined;
  /** Whether a refresh was asked while a read ran. */
  again: boolean;
}

/** The ids the config names. */
const idsOf = (cfg: WhatsAppConnectorConfig): Pick<AccountViewData, 'phoneNumberId' | 'wabaId'> => ({
  phoneNumberId: cfg.phoneNumberId,
  ...(cfg.wabaId === undefined || cfg.wabaId === '' ? {} : { wabaId: cfg.wabaId }),
});

export function createAccountViews(options: AccountViewsOptions): AccountViews {
  const held = new Map<string, Entry>();
  /** Each open connector's picture, by connector id. */
  const pictures = new Map<string, Picture>();

  /** The picture a URI names, while it is the one its connector shows. */
  const pictureAt = (uri: string): Picture | undefined => {
    const at = /^[^:]+:\/\/([^/]+)\/[^/]+$/.exec(uri);
    if (at === null || !uri.startsWith(`${PICTURE_SCHEME}://`)) return undefined;
    let connectorId: string;
    try {
      connectorId = decodeURIComponent(at[1]!);
    }
    catch {
      return undefined;
    }
    const picture = pictures.get(connectorId);
    return picture?.uri === uri ? picture : undefined;
  };

  /** Show `data`, unless the connector closed or opened again since the read began. */
  const show = (connectorId: string, entry: Entry, data: AccountViewData): void => {
    if (held.get(connectorId) !== entry) return;
    entry.data = data;
    entry.view?.setViewData('/', data, 'main');
  };

  const read = async (connectorId: string, entry: Entry): Promise<void> => {
    const cfg = options.configOf(connectorId) ?? entry.cfg;
    const head = idsOf(cfg);
    // What Meta sent last stays on the view while a read runs, and after one fails.
    const { phone, profile, websites, picture, pictureError, refreshedAt } = entry.data;
    const kept = {
      ...(phone === undefined ? {} : { phone }),
      ...(profile === undefined ? {} : { profile }),
      ...(websites === undefined ? {} : { websites }),
      ...(picture === undefined ? {} : { picture }),
      ...(pictureError === undefined ? {} : { pictureError }),
      ...(refreshedAt === undefined ? {} : { refreshedAt }),
    };
    show(connectorId, entry, { ...head, status: 'Reading from Meta', ...kept });
    try {
      // A config Meta cannot answer is not sent to it.
      if (cfg.phoneNumberId === '') throw new Error('phoneNumberId is required');
      if (!cfg.simulate && cfg.token === '') throw new Error('Access token is missing');
      const [number, business] = await Promise.all([
        options.graph.getPhoneNumber(cfg, undefined, PHONE_FIELDS),
        options.graph.getProfile(cfg),
      ]);
      const { profile_picture_url: pictureUrl, ...answer } = business;
      let shown: Pick<AccountViewData, 'picture' | 'pictureError'> = {};
      let served: Picture | undefined;
      if (typeof pictureUrl === 'string' && pictureUrl !== '') {
        try {
          const fetched = await options.graph.fetchPicture(pictureUrl);
          const got = pictureOf(connectorId, fetched.bytes, fetched.mime);
          if ('picture' in got) {
            served = got.picture;
            shown = { picture: got.picture.uri };
          }
          else shown = got;
        }
        catch (error) {
          shown = { pictureError: `The profile picture did not load: ${reason(error)}` };
        }
      }
      // The picture served is the one the view names, and none once the view names none.
      if (held.get(connectorId) === entry) {
        if (served === undefined) pictures.delete(connectorId);
        else pictures.set(connectorId, served);
      }
      const sites = Array.isArray(answer['websites']) ? (answer['websites'] as unknown[]).map((url) => ({ url })) : undefined;
      show(connectorId, entry, {
        ...head,
        status: 'Read from Meta',
        phone: number,
        profile: answer,
        ...(sites === undefined ? {} : { websites: sites }),
        ...shown,
        refreshedAt: new Date(options.now()).toISOString(),
      });
    }
    catch (error) {
      const line = reason(error);
      options.warn(`${connectorId}: the profile was not read: ${line}`);
      show(connectorId, entry, { ...head, status: 'Not read from Meta', ...kept, error: line });
    }
  };

  /*
   * One read runs at a time. A refresh asked while one runs reads once more
   * after it, since what asked, such as a check, may have changed the config.
   */
  const refresh = async (connectorId: string): Promise<void> => {
    const entry = held.get(connectorId);
    if (entry === undefined) return;
    if (entry.reading !== undefined) {
      entry.again = true;
      await entry.reading;
      return;
    }
    entry.reading = (async () => {
      do {
        entry.again = false;
        await read(connectorId, entry);
      } while (entry.again && held.get(connectorId) === entry);
    })().finally(() => { entry.reading = undefined; });
    await entry.reading;
  };

  return {
    attach: (cfg, view) => {
      const data: AccountViewData = { ...idsOf(cfg), status: 'Reading from Meta' };
      held.set(cfg.id, { cfg, view, data, reading: undefined, again: false });
      view?.showView({ ...ACCOUNT_VIEW, dataModel: data as unknown as Record<string, unknown> }, 'main');
    },
    detach: (connectorId) => {
      held.delete(connectorId);
      pictures.delete(connectorId);
    },
    refresh,
    refreshAll: () => {
      for (const connectorId of held.keys()) void refresh(connectorId);
    },
    dataOf: (connectorId) => held.get(connectorId)?.data,
    provider: {
      describe: () => ({ title: 'WhatsApp account pictures', description: 'The profile picture each open WhatsApp connector shows on its Account view.' }),
      // Anyone signed in may read a picture a view names, as anyone may see it on Meta.
      authorize: async (uri) => pictureAt(uri) !== undefined,
      read: async (uri) => {
        const picture = pictureAt(uri);
        if (picture === undefined) throw new Error(`No picture is served at ${uri}`);
        return { data: Buffer.from(picture.bytes).toString('base64'), encoding: 'base64', contentType: picture.mime };
      },
      resolve: async (uri) => {
        const picture = pictureAt(uri);
        if (picture === undefined) throw new Error(`No picture is served at ${uri}`);
        return { uri, type: 'file', size: picture.bytes.byteLength };
      },
    },
  };
}
