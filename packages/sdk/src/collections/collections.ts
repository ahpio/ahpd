/**
 * The collections the host keeps: definitions as data, served as lists.
 *
 * A definition (`definition.ts`) becomes one `ServedList` for each of its
 * lists, with a managed kind whose rows the host keeps in its record store, so
 * nothing here runs code a person or an agent wrote. The definitions are
 * themselves rows of one list, `x-ahpd-collections://`, and a change to one is
 * a change of the served lists: the manager edits `lists` in place and asks its
 * owner to fold again, which is how a plugin that loads later reaches a running
 * host.
 */

import { meets } from './condition.js';
import { checkList, checkListKind } from '../plugins/validate.js';
import type { RecordCollection, RecordStore, StoredRecord } from '../types/records.js';
import type { GrantEntry } from '../types/plugin.js';
import type { KindOperation } from '../types/kinds.js';
import type { ListKind, ListRow, OperationCaller, ServedList, ServedListKind } from '../types/lists.js';
import {
  channelOf,
  checkDefinition,
  LIST_FORM_SCHEMA,
  listNameOf,
  TIMESTAMP_FIELDS,
  type CollectionDefinition,
  type DefinitionKind,
  type DefinitionList,
  type DefinitionOperation,
  type EffectValue,
} from './definition.js';

/** The name, the channel and the grant subject of the list of definitions. */
export const COLLECTIONS_LIST = 'collection';
export const COLLECTIONS_CHANNEL = 'x-ahpd-collections';
export const COLLECTIONS_KIND = 'definition';

/** Who the served lists say registered them. */
const BY = 'the daemon';

/** The record a definition is kept as. */
interface StoredDefinition extends StoredRecord {
  document: CollectionDefinition;
  owner?: string;
  createdBy?: string;
  createdAt: string;
  archived?: boolean;
}

/** What the manager is given. */
export interface CollectionsOptions {
  /** Where definitions and rows are kept. */
  store: RecordStore;
  /**
   * Why a list name or a channel cannot be used, or nothing when it is free.
   * Asked for every derived name, with the name of the definition that asks, so a
   * list of the same definition is not taken by itself.
   */
  taken(name: string, channel: string): string | undefined;
  /** Called after the served lists changed: the daemon folds them into the running host. */
  changed(): void | Promise<void>;
  /** The grant subjects to edit in place, when the caller already holds the object the host reads. */
  grants?: Record<string, GrantEntry>;
  /** A line for the daemon's log about a definition that could not be served. */
  problem(line: string): void;
  now?(): Date;
  id?(): string;
}

/** The manager of definitions. */
export interface Collections {
  /** The served lists: the list of definitions, and one for each list of each live definition. Edited in place. */
  readonly lists: Record<string, ServedList>;
  /** The grant subjects of those lists. Edited in place. */
  readonly grants: Record<string, GrantEntry>;
  /** Read the kept definitions and serve them. Call once, before the first fold. */
  load(): Promise<void>;
  /** The definitions, archived ones included, by name. */
  definitions(): { name: string; title: string; archived: boolean }[];
  /** Keep a definition, new or changed, and serve it. */
  put(document: unknown, caller?: OperationCaller): Promise<string>;
  /** Stop serving a definition and keep it and its rows. */
  archive(name: string): Promise<void>;
  /** Serve an archived definition again. */
  restore(name: string): Promise<void>;
  /** Remove a definition and every row it holds. */
  purge(name: string): Promise<void>;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The fields a row of the kind holds, as a client reads them. */
const schemaOf = (kind: DefinitionKind): Record<string, unknown> => {
  const schema = kind.schema;
  if (kind.storage?.timestamps !== true) return schema;
  const properties = { ...(schema.properties as Record<string, unknown>) };
  for (const field of TIMESTAMP_FIELDS) properties[field] = { type: 'string', format: 'date-time', readOnly: true, title: field === 'createdAt' ? 'Created' : 'Updated' };
  return { ...schema, properties };
};

/** The value an `update` effect sets. */
const valueOf = (value: EffectValue, input: Record<string, unknown> | undefined, now: string): unknown => {
  if (typeof value === 'object' && value !== null) return '$now' in value ? now : input?.[value.$input];
  return value;
};

/** The default a schema gives each property, for a row made without it. */
const defaultsOf = (schema: Record<string, unknown>): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const [field, prop] of Object.entries((schema.properties ?? {}) as Record<string, unknown>)) {
    if (isObject(prop) && prop.default !== undefined) out[field] = prop.default;
  }
  return out;
};

/**
 * Whether a change of a kind's schema leaves its kept rows readable.
 *
 * A property may be added, with a default or not required. A property may not
 * go, and may not change its type, because a row that holds it would no longer
 * match. The answer is why it is refused, or nothing.
 */
const incompatible = (before: DefinitionKind, after: DefinitionKind): string | undefined => {
  const was = (before.schema.properties ?? {}) as Record<string, Record<string, unknown>>;
  const now = (after.schema.properties ?? {}) as Record<string, Record<string, unknown>>;
  for (const [field, prop] of Object.entries(was)) {
    if (now[field] === undefined) return `kind ${before.name} loses the field ${field}, which its rows may hold`;
    if (prop.type !== now[field].type) return `kind ${before.name} changes the type of ${field}`;
  }
  const required = new Set(Array.isArray(after.schema.required) ? after.schema.required as string[] : []);
  for (const field of required) {
    if (was[field] === undefined && now[field]?.default === undefined) return `kind ${before.name} requires the new field ${field} with no default`;
  }
  return undefined;
};

/** Make the manager. */
export function createCollections(options: CollectionsOptions): Collections {
  const now = options.now ?? ((): Date => new Date());
  const newId = options.id ?? ((): string => `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`);
  const lists: Record<string, ServedList> = {};
  const grants: Record<string, GrantEntry> = options.grants ?? {};
  const held = new Map<string, StoredDefinition>();
  /** The list names each definition serves, so a change takes the old ones out. */
  const serving = new Map<string, string[]>();
  let definitionsCollection: Promise<RecordCollection> | undefined;
  const opened = new Map<string, Promise<RecordCollection>>();

  const definitionsStore = (): Promise<RecordCollection> => definitionsCollection ??= options.store.collection('collections', { format: 'json' });
  const rowsStore = (definition: string, kind: string): Promise<RecordCollection> => {
    const key = `${definition}/${kind}`;
    let one = opened.get(key);
    if (one === undefined) {
      one = options.store.collection(`collection-rows/${definition}/${kind}`, { format: 'json' });
      opened.set(key, one);
    }
    return one;
  };

  const actorOf = (caller: OperationCaller | undefined): string | undefined => (caller?.owner === undefined ? undefined : String(caller.owner));

  /** A kind of a definition, served by the managed provider. */
  const managedKind = (definition: CollectionDefinition, list: DefinitionList, kind: DefinitionKind, channel: string): ServedListKind => {
    const timestamps = kind.storage?.timestamps === true;
    const schema = schemaOf(kind);
    const defaults = defaultsOf(kind.schema);
    const toRow = (record: StoredRecord): ListRow => {
      const { id, owner, createdBy, ...fields } = record as StoredRecord & { owner?: string; createdBy?: string };
      void createdBy;
      return { id, ...(typeof owner === 'string' ? { owner } : {}), record: fields };
    };
    const served: ServedListKind = {
      channel,
      name: kind.name,
      title: kind.title,
      ...(kind.description === undefined ? {} : { description: kind.description }),
      ...(kind.icon === undefined ? {} : { icon: kind.icon }),
      ...(kind.emoji === undefined ? {} : { emoji: kind.emoji }),
      class: 'data',
      schema,
      operations: (kind.operations ?? []).map((operation): KindOperation => operationOf(operation, listNameOf(definition.name, list.name))),
      rows: {
        list: async (query) => {
          const text = query.search?.toLowerCase();
          return (await (await rowsStore(definition.name, kind.name)).list()).map(toRow).filter((row) => {
            for (const [field, values] of Object.entries(query.filters)) {
              if (values.length > 0 && !values.includes(String(row.record[field]))) return false;
            }
            if (text === undefined || text === '') return true;
            return (list.search ?? []).some((field) => String(row.record[field] ?? '').toLowerCase().includes(text));
          });
        },
        read: async (id) => {
          const found = await (await rowsStore(definition.name, kind.name)).get(id);
          return found === undefined ? undefined : toRow(found);
        },
      },
      invoke: async (operation, row, input, _process, caller) => {
        const store = await rowsStore(definition.name, kind.name);
        const at = now().toISOString();
        const said = (id: string): void => { served.changed?.(undefined, id); };
        if (operation === 'create') {
          const id = newId();
          const actor = actorOf(caller);
          await store.put({
            ...defaults,
            ...(input ?? {}),
            id,
            ...(actor === undefined ? {} : { owner: actor, createdBy: actor }),
            ...(timestamps ? { createdAt: at, updatedAt: at } : {}),
          });
          said(id);
          return id;
        }
        if (row === undefined) throw new Error(`${operation} needs a row`);
        const kept = await store.get(row.id);
        if (kept === undefined) throw new Error(`${row.id} is not in ${list.name}`);
        if (operation === 'update') {
          await store.put({ ...kept, ...(input ?? {}), id: row.id, ...(timestamps ? { updatedAt: at } : {}) });
          said(row.id);
          return undefined;
        }
        if (operation === 'remove') {
          await store.remove(row.id);
          said(row.id);
          return undefined;
        }
        const declared = (kind.operations ?? []).find((one) => one.id === operation);
        if (declared === undefined) throw new Error(`${kind.name} has no operation ${operation}`);
        if (declared.when !== undefined && !meets(declared.when, kept)) {
          throw new Error(`${operation} does not apply to this row`);
        }
        if (declared.effect.type === 'remove') {
          await store.remove(row.id);
        }
        else {
          const set: Record<string, unknown> = {};
          for (const [field, value] of Object.entries(declared.effect.values)) set[field] = valueOf(value, input, at);
          await store.put({ ...kept, ...set, id: row.id, ...(timestamps ? { updatedAt: at } : {}) });
        }
        said(row.id);
        return undefined;
      },
      by: BY,
      problem: (line) => { options.problem(line); },
    };
    return served;
  };

  /** A declarative operation as the host lists it. `when` is answered by `offered`. */
  const operationOf = (operation: DefinitionOperation, listName: string): KindOperation => ({
    id: operation.id,
    ...(operation.label === undefined ? {} : { label: operation.label }),
    ...(operation.description === undefined ? {} : { description: operation.description }),
    ...(operation.icon === undefined ? {} : { icon: operation.icon }),
    // Its own parameters, not the row's fields: a form for them starts from their defaults, even where a field shares a name with the row's.
    ...(operation.input === undefined ? {} : { input: { ...operation.input, 'x-prefill': false } }),
    ...(operation.confirmation === undefined ? {} : { confirmation: operation.confirmation }),
    ...(operation.ask === undefined ? {} : { ask: operation.ask }),
    ...(operation.tone === undefined ? {} : { tone: operation.tone }),
    // Always said, so a question's words never move a button into the danger zone.
    danger: operation.danger === true,
    ...(operation.effect.type === 'remove' ? { grant: `${listName}:delete` } : {}),
    ...(operation.when === undefined ? {} : {
      offered: (record: Record<string, unknown>): boolean => meets(operation.when!, record),
    }),
  });

  /** The served list for one list of a definition, checked as `registerList` and `registerKind` check theirs. */
  const servedOf = (definition: CollectionDefinition, list: DefinitionList): ServedList => {
    const name = listNameOf(definition.name, list.name);
    const channel = channelOf(name);
    const declaration = {
      name,
      channel,
      title: list.title,
      ...(list.description === undefined ? {} : { description: list.description }),
      // A list that names no icon or emoji of its own takes its collection's.
      ...((list.icon ?? definition.icon) === undefined ? {} : { icon: list.icon ?? definition.icon }),
      ...((list.emoji ?? definition.emoji) === undefined ? {} : { emoji: list.emoji ?? definition.emoji }),
      ...(list.filters === undefined ? {} : { filters: list.filters }),
      ...(list.search === undefined ? {} : { search: list.search }),
      ...(list.sorts === undefined ? {} : { sorts: list.sorts }),
      ...(list.defaultSort === undefined ? {} : { defaultSort: list.defaultSort }),
      ...(list.display === undefined ? {} : { display: list.display }),
      open: list.open ?? { kind: 'detail' as const },
    };
    checkList(declaration, BY);
    const kinds: Record<string, ServedListKind> = {};
    for (const kind of list.kinds) {
      const made = managedKind(definition, list, kind, channel);
      checkListKind(made, BY);
      kinds[kind.name] = made;
    }
    return {
      ...declaration,
      by: BY,
      declaredBy: [BY],
      filters: [...(list.filters ?? [])],
      search: [...(list.search ?? [])],
      sorts: [...(list.sorts ?? [])],
      kinds,
    } as ServedList;
  };

  /** Serve, or stop serving, the lists of one definition. */
  const place = (name: string): void => {
    for (const old of serving.get(name) ?? []) {
      delete lists[old];
      delete grants[old];
    }
    serving.delete(name);
    const one = held.get(name);
    if (one === undefined || one.archived === true) return;
    const names: string[] = [];
    for (const list of one.document.lists) {
      const listName = listNameOf(one.document.name, list.name);
      lists[listName] = servedOf(one.document, list);
      grants[listName] = { title: list.title, description: `Rows of ${one.document.title}: ${list.title}.`, operations: ['get', 'put', 'delete'] };
      names.push(listName);
    }
    serving.set(name, names);
  };

  const definitionRow = (stored: StoredDefinition): ListRow => ({
    id: stored.id,
    ...(stored.owner === undefined ? {} : { owner: stored.owner }),
    record: {
      name: stored.id,
      title: stored.document.title,
      description: stored.document.description ?? '',
      icon: stored.document.icon ?? '',
      emoji: stored.document.emoji ?? '',
      lists: stored.document.lists,
      listCount: stored.document.lists.length,
      archived: stored.archived === true,
      createdAt: stored.createdAt,
    },
  });

  /** The document a form's fields make: the fixed fields, and the lists as the one part written as JSON. */
  const documentOf = (input: Record<string, unknown> | undefined): unknown => {
    if (input === undefined) throw new Error('a collection needs a name, a title and lists');
    const { name, title, description, icon, emoji, lists: made } = input;
    return {
      version: 1,
      name,
      title,
      ...(typeof description === 'string' && description !== '' ? { description } : {}),
      ...(typeof icon === 'string' && icon !== '' ? { icon } : {}),
      ...(typeof emoji === 'string' && emoji !== '' ? { emoji } : {}),
      lists: made,
    };
  };

  const refuseTaken = (document: CollectionDefinition, previous: CollectionDefinition | undefined): void => {
    const mine = new Set((previous?.lists ?? []).map((list) => listNameOf(previous!.name, list.name)));
    for (const list of document.lists) {
      const name = listNameOf(document.name, list.name);
      if (mine.has(name)) continue;
      if (lists[name] !== undefined) throw new Error(`${name} cannot be used: another collection serves it`);
      const channel = channelOf(name);
      const why = options.taken(name, channel);
      if (why !== undefined) throw new Error(`${name} cannot be used: ${why}`);
    }
  };

  const collectionsKind: ServedListKind = {
    channel: COLLECTIONS_CHANNEL,
    name: COLLECTIONS_KIND,
    title: 'Collection',
    description: 'A list and its kinds, written as data. The host keeps the rows.',
    removeWords: {
      label: 'Archive',
      confirmation: 'Archive this collection? Its lists go away; its rows are kept.',
      description: 'Takes its lists away. The rows are kept, and Restore brings it back.',
    },
    class: 'data',
    schema: {
      type: 'object',
      properties: {
        name: { type: 'string', title: 'Name', description: 'A slug: lowercase letters, digits and dashes. It names the lists and their grants, and it does not change.', pattern: '^[a-z][a-z0-9-]{0,23}$' },
        title: { type: 'string', title: 'Title' },
        description: { type: 'string', title: 'Description' },
        icon: { type: 'string', title: 'Icon' },
        emoji: { type: 'string', title: 'Emoji', description: 'One emoji a client draws for the collection, before the icon.' },
        lists: {
          type: 'array',
          title: 'Lists',
          minItems: 1,
          items: LIST_FORM_SCHEMA,
          default: [
            {
              name: 'items',
              title: 'Items',
              kinds: [{ name: 'item', title: 'Item', schema: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] }, storage: { timestamps: true } }],
            },
          ],
        },
        listCount: { type: 'integer', title: 'Lists held', readOnly: true },
        archived: { type: 'boolean', title: 'Archived', readOnly: true },
        createdAt: { type: 'string', format: 'date-time', title: 'Created', readOnly: true },
      },
      required: ['name', 'title', 'lists'],
    },
    operations: [
      { id: 'restore', label: 'Restore', description: 'Serve an archived collection again.', offered: (record) => record.archived === true },
      { id: 'purge', label: 'Delete with its rows', description: 'Deletes the collection and every row it holds. This can\'t be undone.', danger: true, confirmation: 'Delete this collection and every row it holds?', grant: `${COLLECTIONS_LIST}:purge` },
    ],
    rows: {
      list: () => [...held.values()].map(definitionRow),
      read: (id) => {
        const one = held.get(id);
        return one === undefined ? undefined : definitionRow(one);
      },
    },
    invoke: async (operation, row, input, _process, caller) => {
      if (operation === 'create' || operation === 'update') {
        if (operation === 'update' && input?.name !== undefined && input.name !== row?.id) throw new Error('an update keeps the name of the collection');
        return await api.put(documentOf(operation === 'update' ? { name: row?.id, ...input } : input), caller);
      }
      if (row === undefined) throw new Error(`${operation} needs a row`);
      if (operation === 'remove') await api.archive(row.id);
      else if (operation === 'restore') await api.restore(row.id);
      else if (operation === 'purge') await api.purge(row.id);
      else throw new Error(`a collection has no operation ${operation}`);
      return undefined;
    },
    by: BY,
    problem: (line) => { options.problem(line); },
  };

  const own: ServedList = {
    name: COLLECTIONS_LIST,
    channel: COLLECTIONS_CHANNEL,
    title: 'Collections',
    description: 'Lists made from a definition, with their rows kept by the host.',
    icon: 'database',
    filters: [{ field: 'archived', type: 'boolean' }],
    search: ['name', 'title'],
    sorts: ['name', 'title', 'createdAt'],
    defaultSort: 'name',
    display: { placement: 'manage', title: 'title', subtitle: 'description', badge: 'name', timestamp: 'createdAt' },
    open: { kind: 'detail' },
    by: BY,
    declaredBy: [BY],
    kinds: { [COLLECTIONS_KIND]: collectionsKind },
  };
  lists[COLLECTIONS_LIST] = own;
  grants[COLLECTIONS_LIST] = {
    title: 'Collections',
    description: 'Make, change, archive and delete lists written as data.',
    operations: ['get', 'put', 'delete', 'purge'],
  };

  const persist = async (stored: StoredDefinition): Promise<void> => {
    await (await definitionsStore()).put(stored);
    held.set(stored.id, stored);
  };

  const api: Collections = {
    lists,
    grants,
    load: async () => {
      for (const record of await (await definitionsStore()).list()) {
        const stored = record as StoredDefinition;
        try {
          checkDefinition(stored.document);
          held.set(stored.id, stored);
          place(stored.id);
        }
        catch (error) {
          held.delete(stored.id);
          options.problem(`collection ${stored.id} is not served: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    },
    definitions: () => [...held.values()].map((one) => ({ name: one.id, title: one.document.title, archived: one.archived === true })),
    put: async (value, caller) => {
      const document = checkDefinition(value);
      const before = held.get(document.name);
      if (before?.archived === true) throw new Error(`${document.name} is archived: restore it before a change`);
      refuseTaken(document, before?.document);
      for (const list of document.lists) servedOf(document, list);
      if (before !== undefined) {
        for (const list of before.document.lists) {
          const next = document.lists.find((one) => one.name === list.name);
          if (next === undefined) throw new Error(`the list ${list.name} cannot go while its rows are kept: archive the collection instead`);
          for (const kind of list.kinds) {
            const kept = next.kinds.find((one) => one.name === kind.name);
            if (kept === undefined) throw new Error(`the kind ${kind.name} cannot go while its rows are kept`);
            const why = incompatible(kind, kept);
            if (why !== undefined) throw new Error(why);
          }
        }
      }
      const actor = actorOf(caller);
      await persist({
        id: document.name,
        document,
        createdAt: before?.createdAt ?? now().toISOString(),
        ...(before?.owner !== undefined ? { owner: before.owner } : actor === undefined ? {} : { owner: actor }),
        ...(before?.createdBy !== undefined ? { createdBy: before.createdBy } : actor === undefined ? {} : { createdBy: actor }),
      });
      place(document.name);
      await options.changed();
      collectionsKind.changed?.(undefined, document.name);
      return document.name;
    },
    archive: async (name) => {
      const one = held.get(name);
      if (one === undefined) throw new Error(`there is no collection ${name}`);
      if (one.archived === true) return;
      await persist({ ...one, archived: true });
      place(name);
      await options.changed();
      collectionsKind.changed?.(undefined, name);
    },
    restore: async (name) => {
      const one = held.get(name);
      if (one === undefined) throw new Error(`there is no collection ${name}`);
      if (one.archived !== true) return;
      refuseTaken(one.document, undefined);
      const { archived, ...rest } = one;
      void archived;
      await persist(rest);
      place(name);
      await options.changed();
      collectionsKind.changed?.(undefined, name);
    },
    purge: async (name) => {
      const one = held.get(name);
      if (one === undefined) throw new Error(`there is no collection ${name}`);
      for (const list of one.document.lists) {
        for (const kind of list.kinds) {
          const store = await rowsStore(name, kind.name);
          for (const row of await store.list()) await store.remove(row.id);
          opened.delete(`${name}/${kind.name}`);
        }
      }
      await (await definitionsStore()).remove(name);
      held.delete(name);
      place(name);
      await options.changed();
      collectionsKind.changed?.(undefined, name);
    },
  };
  return api;
}
