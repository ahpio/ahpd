/**
 * Applications: a composition of views, resources and operations, written as data.
 *
 * An application owns no rows and no storage. It names resources by URI and
 * operations by id, and a client draws its navigation and its views from the
 * descriptor. It is independent of lists: a resource never names an
 * application, an application needs no resource, and registering one grants
 * nothing, because every read and every operation is checked on the resource
 * with the caller's own grants when it is used.
 *
 * The descriptors are served as rows of `x-ahpd-apps://`. That is how a client
 * discovers them, and the channel is the only part this shares with the lists.
 */

import { checkEmoji } from '../utils/emoji.js';
import { isRecordSlug } from '../resources/records.js';
import type { KindOperation } from '../types/kinds.js';
import type { ListRow, OperationCaller, ServedList, ServedListKind } from '../types/lists.js';
import type { GrantEntry } from '../types/plugin.js';
import type { RecordCollection, RecordStore, StoredRecord } from '../types/records.js';

/** The version of the descriptor format this host reads. */
export const APP_VERSION = 1;

/** The name, the channel and the grant subject of the list of applications. */
export const APPS_LIST = 'app';
export const APPS_CHANNEL = 'x-ahpd-apps';
export const APPS_KIND = 'application';

/** What a view shows: a query of a channel, one row, or a page a provider serves. */
export type ResourceRef =
  | { channel: string; query?: string }
  | { row: string }
  | { page: string };

/** The kinds of view this host knows. A client that does not know one draws it as a list. */
export type AppViewType = 'list' | 'detail' | 'form' | 'page';

export interface AppView {
  id: string;
  title: string;
  icon?: string;
  /** A `when` clause a client evaluates over its store and the caller's grants. */
  when?: string;
  type: AppViewType;
  source: ResourceRef;
  /** The view type's own options, such as `groupBy`. */
  options?: Record<string, unknown>;
}

export interface AppAction {
  id: string;
  label: string;
  icon?: string;
  /** The operation it runs, through `x-ahpd/invokeOperation`. */
  operation: { channel: string; id: string; input?: Record<string, unknown> };
  /** The views it appears on. Absent, all of them. */
  on?: string[];
}

/** One application: the document a person, a plugin or an agent writes. */
export interface AppDescriptor {
  version: typeof APP_VERSION;
  id: string;
  title: string;
  description?: string;
  icon?: string;
  /** One emoji a client draws, before `icon`. */
  emoji?: string;
  placement?: 'primary' | 'secondary' | 'manage';
  /** Channels and grants it expects. A missing one shows as unavailable and never refuses a registration. */
  requires?: { channels?: string[]; grants?: string[] };
  views: AppView[];
  /** The view ids, in the order a client shows them. Absent, the views in order. */
  nav?: string[];
  /** The view a client opens first. */
  entry?: string;
  actions?: AppAction[];
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const MAX_VIEWS = 24;
const MAX_ACTIONS = 48;
const MAX_BYTES = 64 * 1024;
/** Ids a person or an agent may not take: the host's own applications, and a plugin's. */
const RESERVED_ID = /^(?:host|plugin|ahpd)(?:-|$)/;
const VIEW_TYPES: readonly string[] = ['list', 'detail', 'form', 'page'];
const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;
/** A scheme a page or a row may not name: what the client could open as code or a file. */
const NOT_A_RESOURCE = /^(?:javascript|data|file|blob|vbscript):/i;

const text = (held: Record<string, unknown>, member: string, where: string, required: boolean): void => {
  const value = held[member];
  if (value === undefined && !required) return;
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`${where}: ${member} must be a non-empty string${required ? '' : ', or absent'}`);
};

const checkRef = (source: unknown, where: string): void => {
  if (!isObject(source)) throw new Error(`${where}: source must be { channel }, { row } or { page }`);
  const keys = ['channel', 'row', 'page'].filter((key) => source[key] !== undefined);
  if (keys.length !== 1) throw new Error(`${where}: source must name exactly one of channel, row or page`);
  const key = keys[0] as string;
  const uri = source[key];
  if (typeof uri !== 'string' || !SCHEME.test(uri) || NOT_A_RESOURCE.test(uri)) throw new Error(`${where}: source.${key} must be a resource URI such as x-ahpd-tasks://`);
  if (key === 'page' && !uri.startsWith('ui://')) throw new Error(`${where}: source.page must be a ui:// URI`);
  if (source.query !== undefined && (key !== 'channel' || typeof source.query !== 'string')) throw new Error(`${where}: query belongs to a channel and must be a string`);
};

/** Check one descriptor and answer it, or throw with the first rule it breaks. The form only: whether a resource exists is checked when it is used. */
export const checkApp = (value: unknown): AppDescriptor => {
  if (!isObject(value)) throw new Error('an application must be an object');
  if (JSON.stringify(value).length > MAX_BYTES) throw new Error(`an application must be under ${String(MAX_BYTES / 1024)} KiB`);
  if (value.version !== APP_VERSION) throw new Error(`version must be ${String(APP_VERSION)}`);
  if (typeof value.id !== 'string' || !isRecordSlug(value.id)) throw new Error('id must be a slug (lowercase letters, digits and dashes, starting with a letter)');
  if (RESERVED_ID.test(value.id)) throw new Error(`id ${value.id} is kept for the host's and the plugins' own applications`);
  const where = `application ${value.id}`;
  text(value, 'title', where, true);
  for (const member of ['description', 'icon']) text(value, member, where, false);
  checkEmoji(value, 'emoji', where);
  if (value.placement !== undefined && value.placement !== 'primary' && value.placement !== 'secondary' && value.placement !== 'manage') {
    throw new Error(`${where}: placement must be primary, secondary or manage`);
  }
  if (!Array.isArray(value.views) || value.views.length > MAX_VIEWS) throw new Error(`${where}: views must be a list of at most ${String(MAX_VIEWS)}`);
  const ids = new Set<string>();
  for (const view of value.views as unknown[]) {
    if (!isObject(view) || typeof view.id !== 'string' || !isRecordSlug(view.id)) throw new Error(`${where}: a view needs a slug id`);
    if (ids.has(view.id)) throw new Error(`${where}: two views are named ${view.id}`);
    ids.add(view.id);
    const here = `${where} view ${view.id}`;
    text(view, 'title', here, true);
    for (const member of ['icon', 'when']) text(view, member, here, false);
    if (typeof view.type !== 'string' || !VIEW_TYPES.includes(view.type)) throw new Error(`${here}: type must be ${VIEW_TYPES.join(', ')}`);
    checkRef(view.source, here);
    if (view.options !== undefined && !isObject(view.options)) throw new Error(`${here}: options must be an object`);
  }
  for (const member of ['nav', 'entry'] as const) {
    const held = value[member];
    if (held === undefined) continue;
    const named = Array.isArray(held) ? held : [held];
    if (member === 'nav' && !Array.isArray(held)) throw new Error(`${where}: nav must be a list of view ids`);
    if (named.some((one) => typeof one !== 'string' || !ids.has(one))) throw new Error(`${where}: ${member} must name views of the application`);
  }
  if (value.actions !== undefined) {
    if (!Array.isArray(value.actions) || value.actions.length > MAX_ACTIONS) throw new Error(`${where}: actions must be a list of at most ${String(MAX_ACTIONS)}`);
    const seen = new Set<string>();
    for (const action of value.actions as unknown[]) {
      if (!isObject(action) || typeof action.id !== 'string' || !isRecordSlug(action.id)) throw new Error(`${where}: an action needs a slug id`);
      if (seen.has(action.id)) throw new Error(`${where}: two actions are named ${action.id}`);
      seen.add(action.id);
      const here = `${where} action ${action.id}`;
      text(action, 'label', here, true);
      text(action, 'icon', here, false);
      const operation = action.operation;
      if (!isObject(operation) || typeof operation.channel !== 'string' || !SCHEME.test(operation.channel) || typeof operation.id !== 'string' || operation.id === '') {
        throw new Error(`${here}: operation must be { channel, id }`);
      }
      if (operation.input !== undefined && !isObject(operation.input)) throw new Error(`${here}: operation.input must be an object`);
      if (action.on !== undefined && (!Array.isArray(action.on) || action.on.some((one) => typeof one !== 'string' || !ids.has(one)))) {
        throw new Error(`${here}: on must name views of the application`);
      }
    }
  }
  if (value.requires !== undefined) {
    const requires = value.requires;
    if (!isObject(requires)) throw new Error(`${where}: requires must be an object`);
    for (const member of ['channels', 'grants']) {
      const held = requires[member];
      if (held !== undefined && (!Array.isArray(held) || held.some((one) => typeof one !== 'string'))) throw new Error(`${where}: requires.${member} must be a list of strings`);
    }
  }
  return value as unknown as AppDescriptor;
};

/** The record an application is kept as. */
interface StoredApp extends StoredRecord {
  descriptor: AppDescriptor;
  owner?: string;
  createdBy?: string;
  createdAt: string;
}

export interface AppsOptions {
  store: RecordStore;
  /** The lists and grants to edit in place, when the caller already holds the objects the host reads. */
  lists?: Record<string, ServedList>;
  grants?: Record<string, GrantEntry>;
  problem(line: string): void;
  now?(): Date;
}

export interface Apps {
  load(): Promise<void>;
  /** Keep an application, new or changed. Answers its id. */
  put(descriptor: unknown, caller?: OperationCaller): Promise<string>;
  remove(id: string): Promise<void>;
  /** The descriptors kept, by id. */
  descriptors(): AppDescriptor[];
}

const BY = 'the daemon';

/** Make the manager, and put the list of applications where the host reads its lists. */
export function createApps(options: AppsOptions): Apps {
  const now = options.now ?? ((): Date => new Date());
  const held = new Map<string, StoredApp>();
  let collection: Promise<RecordCollection> | undefined;
  const store = (): Promise<RecordCollection> => collection ??= options.store.collection('apps', { format: 'json' });

  const toRow = (one: StoredApp): ListRow => ({
    id: one.id,
    ...(one.owner === undefined ? {} : { owner: one.owner }),
    record: {
      id: one.id,
      title: one.descriptor.title,
      description: one.descriptor.description ?? '',
      viewCount: one.descriptor.views.length,
      placement: one.descriptor.placement ?? 'secondary',
      createdAt: one.createdAt,
      descriptor: one.descriptor,
    },
  });

  const kind: ServedListKind = {
    channel: APPS_CHANNEL,
    name: APPS_KIND,
    title: 'Application',
    description: 'A composition of views, resources and operations. It owns no rows.',
    class: 'data',
    schema: {
      type: 'object',
      properties: {
        descriptor: { type: 'object', title: 'Application' },
        title: { type: 'string', title: 'Title', readOnly: true },
        description: { type: 'string', title: 'Description', readOnly: true },
        viewCount: { type: 'integer', title: 'Views', readOnly: true },
        createdAt: { type: 'string', format: 'date-time', title: 'Created', readOnly: true },
      },
      required: ['descriptor'],
    },
    operations: [] as KindOperation[],
    rows: {
      list: () => [...held.values()].map(toRow),
      read: (id) => {
        const one = held.get(id);
        return one === undefined ? undefined : toRow(one);
      },
    },
    invoke: async (operation, row, input, _process, caller) => {
      if (operation === 'create' || operation === 'update') {
        const descriptor = input?.descriptor;
        if (operation === 'update' && isObject(descriptor) && descriptor.id !== row?.id) throw new Error('an update keeps the id of the application');
        return await api.put(descriptor, caller);
      }
      if (operation === 'remove' && row !== undefined) {
        await api.remove(row.id);
        return undefined;
      }
      throw new Error(`an application has no operation ${operation}`);
    },
    by: BY,
    problem: (line) => { options.problem(line); },
  };

  const list: ServedList = {
    name: APPS_LIST,
    channel: APPS_CHANNEL,
    title: 'Applications',
    description: 'Compositions of views, resources and operations.',
    icon: 'apps',
    search: ['id', 'title'],
    sorts: ['id', 'title', 'createdAt'],
    defaultSort: 'id',
    display: { placement: 'manage', title: 'title', subtitle: 'description', meta: ['id'], timestamp: 'createdAt' },
    open: { kind: 'detail' },
    by: BY,
    declaredBy: [BY],
    filters: [],
    kinds: { [APPS_KIND]: kind },
  };
  (options.lists ??= {})[APPS_LIST] = list;
  (options.grants ??= {})[APPS_LIST] = {
    title: 'Applications',
    description: 'Make, change and remove applications. It grants no access to what they show.',
    operations: ['get', 'put', 'delete'],
  };

  const api: Apps = {
    load: async () => {
      for (const record of await (await store()).list()) {
        const stored = record as StoredApp;
        try {
          checkApp(stored.descriptor);
          held.set(stored.id, stored);
        }
        catch (error) {
          options.problem(`application ${stored.id} is not served: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    },
    put: async (value, caller) => {
      const descriptor = checkApp(value);
      const before = held.get(descriptor.id);
      const actor = caller?.owner === undefined ? undefined : String(caller.owner);
      const stored: StoredApp = {
        id: descriptor.id,
        descriptor,
        createdAt: before?.createdAt ?? now().toISOString(),
        ...(before?.owner !== undefined ? { owner: before.owner } : actor === undefined ? {} : { owner: actor }),
        ...(before?.createdBy !== undefined ? { createdBy: before.createdBy } : actor === undefined ? {} : { createdBy: actor }),
      };
      await (await store()).put(stored);
      held.set(descriptor.id, stored);
      kind.changed?.(undefined, descriptor.id);
      return descriptor.id;
    },
    remove: async (id) => {
      if (!held.has(id)) throw new Error(`there is no application ${id}`);
      await (await store()).remove(id);
      held.delete(id);
      kind.changed?.(undefined, id);
    },
    descriptors: () => [...held.values()].map((one) => one.descriptor),
  };
  return api;
}
