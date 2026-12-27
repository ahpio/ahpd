/**
 * The connector's account view, on its `main` surface: the profile Meta serves for the account.
 *
 * The profile is read when the connector opens, after each check and every
 * six hours, and kept in memory with the picture. A read never holds the
 * open back, and a failed read is a line in the view, not a broken connector.
 *
 * The view shows Meta's values as they came, under `/profile` by Meta's own
 * field names. A field Meta did not send is not in the data, so a client
 * draws it as missing rather than as empty text.
 *
 * The picture is read once per read of the profile, because Meta's CDN URL
 * expires and may not load in another origin. It is kept in memory and served
 * at `instagram-picture://<connector id>/<hash>.<ext>`, which the data names: a
 * view holds 64 KiB, and a profile picture is often more. Anyone signed in to
 * the host may read it, as anyone may see it on Meta. The hash changes with
 * the picture, so a client that keeps what it read sees a new one.
 */

import { createHash } from 'node:crypto';
import { reason } from '@ahpd/sdk';
import type { PluginView, ResourceProvider, ViewHandle } from '@ahpd/sdk';
import { accountPathOf } from './adapter.js';
import { InstagramError } from './graph.js';
import type { GraphClient } from './graph.js';
import { LOGIN_TITLES } from './types.js';
import type { InstagramConnectorConfig } from './types.js';

/** How often an open connector's profile is read again. */
export const PROFILE_EVERY_MS = 6 * 3_600_000;

/** The largest picture kept and served, in bytes. */
export const PICTURE_MAX_BYTES = 256 * 1024;

/** The scheme each open connector's picture is served at. */
export const PICTURE_SCHEME = 'instagram-picture';

/** The picture types a client draws, by the extension the URI ends with. */
const PICTURE_TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp' };

/** A picture read from Meta, and the URI the view names it by. */
export interface Picture {
  uri: string;
  bytes: Uint8Array;
  mime: string;
}

/** What every setup asks for, as the account's own Graph API node serves it. */
const FIELDS: Record<InstagramConnectorConfig['login'], string> = {
  instagram: 'user_id,username,name,profile_picture_url,followers_count,follows_count,media_count',
  facebook: 'id,username,name,profile_picture_url,followers_count,follows_count,media_count',
  unified: 'id,username,name,profile_picture_url,followers_count,follows_count,media_count',
};

/** The fields asked for beside them, which a read leaves out when Meta refuses them. */
const MORE_FIELDS = 'biography,website';

/** What the account view's data model holds. */
export interface AccountViewData {
  /** The setup, as a person reads it: `Instagram Login`, `Facebook Login` or `Unified Login`. */
  setup: string;
  /** The account id the connector serves, once it is known. */
  accountId?: string;
  /** The Meta app id the connector names. */
  appId?: string;
  /** `Reading from Meta`, `Read from Meta` or `Not read from Meta`. */
  status: string;
  /** Meta's answer, as it came, less `profile_picture_url`. */
  profile?: Record<string, unknown>;
  /** The picture's URI, at `PICTURE_SCHEME`. */
  picture?: string;
  /** Why the picture is not shown, when Meta named one. */
  pictureError?: string;
  /** When the profile was last read, as an ISO time. */
  refreshedAt?: string;
  /** Why the last read failed. */
  error?: string;
}

/** The account view: the picture, the profile, the ids and the last read. */
export const ACCOUNT_VIEW: PluginView = {
  root: 'root',
  components: {
    root: {
      id: 'root',
      component: 'Column',
      children: ['picture', 'username', 'name', 'biography', 'website', 'followers', 'follows', 'media', 'sep', 'accountId', 'setup', 'appId', 'status', 'read', 'error', 'pictureError'],
    },
    picture: { id: 'picture', component: 'Image', url: { path: '/picture' }, variant: 'avatar', label: 'Profile picture' },
    username: { id: 'username', component: 'KeyValue', label: 'Username', value: { path: '/profile/username' } },
    name: { id: 'name', component: 'KeyValue', label: 'Name', value: { path: '/profile/name' } },
    biography: { id: 'biography', component: 'KeyValue', label: 'Biography', value: { path: '/profile/biography' } },
    website: { id: 'website', component: 'KeyValue', label: 'Website', value: { path: '/profile/website' } },
    followers: { id: 'followers', component: 'KeyValue', label: 'Followers', value: { path: '/profile/followers_count' } },
    follows: { id: 'follows', component: 'KeyValue', label: 'Follows', value: { path: '/profile/follows_count' } },
    media: { id: 'media', component: 'KeyValue', label: 'Media', value: { path: '/profile/media_count' } },
    sep: { id: 'sep', component: 'Divider' },
    accountId: { id: 'accountId', component: 'KeyValue', label: 'Account id', value: { path: '/accountId' } },
    setup: { id: 'setup', component: 'KeyValue', label: 'Setup', value: { path: '/setup' } },
    appId: { id: 'appId', component: 'KeyValue', label: 'App id', value: { path: '/appId' } },
    status: { id: 'status', component: 'KeyValue', label: 'Profile', value: { path: '/status' } },
    read: { id: 'read', component: 'KeyValue', label: 'Last read', child: 'readAt' },
    readAt: { id: 'readAt', component: 'DateTime', value: { path: '/refreshedAt' }, format: 'auto' },
    error: { id: 'error', component: 'Text', text: { path: '/error' } },
    pictureError: { id: 'pictureError', component: 'Text', text: { path: '/pictureError' } },
  },
};

/** Read the account's profile, leaving out `biography` and `website` when Meta refuses them. */
export const readProfile = async (graph: GraphClient, cfg: InstagramConnectorConfig): Promise<Record<string, unknown>> => {
  const path = cfg.login === 'instagram' ? 'me' : accountPathOf(cfg);
  try {
    return await graph.request(cfg, path, { query: { fields: `${FIELDS[cfg.login]},${MORE_FIELDS}` } });
  }
  catch (error) {
    // Meta answers a field a node does not serve with a plain error; the read is asked again without the two.
    if (!(error instanceof InstagramError) || error.code !== 'meta_error') throw error;
    return await graph.request(cfg, path, { query: { fields: FIELDS[cfg.login] } });
  }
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
  attach(cfg: InstagramConnectorConfig, view: ViewHandle | undefined): void;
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
  /** The open config of a connector, with what the check learned of it. */
  configOf(connectorId: string): InstagramConnectorConfig | undefined;
  now: () => number;
  /** Where a failed read is logged. */
  warn(line: string): void;
  /** Why a config cannot be read at all, such as a missing token, so no call is made; `undefined` when it can. */
  unreadable?(cfg: InstagramConnectorConfig): string | undefined;
}

/** One open connector: its config, its view, what the view shows and the read running now. */
interface Entry {
  cfg: InstagramConnectorConfig;
  view: ViewHandle | undefined;
  data: AccountViewData;
  reading: Promise<void> | undefined;
  /** Whether a refresh was asked while a read ran. */
  again: boolean;
}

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

  /** The ids the config names now, which a check may have just learned. */
  const idsOf = (cfg: InstagramConnectorConfig): Pick<AccountViewData, 'accountId' | 'appId'> => ({
    ...(cfg.accountId === '' ? {} : { accountId: cfg.accountId }),
    ...(cfg.appId === undefined || cfg.appId === '' ? {} : { appId: cfg.appId }),
  });

  /** Show `data`, unless the connector closed or opened again since the read began. */
  const show = (connectorId: string, entry: Entry, data: AccountViewData): void => {
    if (held.get(connectorId) !== entry) return;
    entry.data = data;
    entry.view?.setViewData('/', data, 'main');
  };

  const read = async (connectorId: string, entry: Entry): Promise<void> => {
    const cfg = options.configOf(connectorId) ?? entry.cfg;
    const head = { setup: LOGIN_TITLES[cfg.login], ...idsOf(cfg) };
    // What Meta sent last stays on the view while a read runs, and after one fails.
    const { profile, picture, pictureError, refreshedAt } = entry.data;
    const kept = {
      ...(profile === undefined ? {} : { profile }),
      ...(picture === undefined ? {} : { picture }),
      ...(pictureError === undefined ? {} : { pictureError }),
      ...(refreshedAt === undefined ? {} : { refreshedAt }),
    };
    show(connectorId, entry, { ...head, status: 'Reading from Meta', ...kept });
    try {
      const unreadable = options.unreadable?.(cfg);
      if (unreadable !== undefined) throw new Error(unreadable);
      const { profile_picture_url: pictureUrl, ...answer } = await readProfile(options.graph, cfg);
      let shown: Pick<AccountViewData, 'picture' | 'pictureError'> = {};
      let served: Picture | undefined;
      if (typeof pictureUrl === 'string' && pictureUrl !== '') {
        try {
          const fetched = await options.graph.fetchBytes(pictureUrl);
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
      show(connectorId, entry, { ...head, status: 'Read from Meta', profile: answer, ...shown, refreshedAt: new Date(options.now()).toISOString() });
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
      const data: AccountViewData = { setup: LOGIN_TITLES[cfg.login], ...idsOf(cfg), status: 'Reading from Meta' };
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
      describe: () => ({ title: 'Instagram account pictures', description: 'The profile picture each open Instagram connector shows on its Account view.' }),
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
