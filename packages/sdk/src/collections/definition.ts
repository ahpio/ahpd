/**
 * A collection definition: a list and its kinds, written as data.
 *
 * A person or an agent writes one as JSON, and the host keeps it and serves it
 * as ordinary lists (`registerList` and `registerKind` over a managed store),
 * so a client, an agent and an automation read it as they read any list. It
 * carries no code: a kind's verbs are a closed `effect`, and its rows are kept
 * by the host.
 *
 * The derived names are the host's, never the author's, so a definition cannot
 * take the name of a list that already exists.
 */

import { checkCondition, type Condition } from './condition.js';
import { checkEmoji } from '../utils/emoji.js';
import { isRecordSlug } from '../resources/records.js';

/** The version of the definition format this host reads. */
export const DEFINITION_VERSION = 1;

/** The prefix every list made from a definition carries. Reserved to definitions. */
export const COLLECTION_PREFIX = 'col-';

/** The fields a kind adds to its schema, read only, when it keeps timestamps. */
export const TIMESTAMP_FIELDS: readonly string[] = ['createdAt', 'updatedAt'];

/** Ids the host serves for every kind, which an operation of a definition may not take. */
const RESERVED_OPERATIONS: ReadonlySet<string> = new Set(['create', 'update', 'remove', 'enable', 'disable', 'start', 'stop']);

/** A value an `update` effect sets: a literal, the time now, or a field of the operation's input. */
export type EffectValue = string | number | boolean | null | { $now: true } | { $input: string };

/** What an operation of a definition does to its row. The set is closed. */
export type OperationEffect =
  | { type: 'update'; values: Record<string, EffectValue> }
  | { type: 'remove' };

/** One operation of a kind, with an effect in place of code. */
export interface DefinitionOperation {
  id: string;
  label?: string;
  description?: string;
  icon?: string;
  /** The form of the operation's input, as JSON Schema. */
  input?: Record<string, unknown>;
  /** The words of the question a client asks. It changes the words and nothing else. */
  confirmation?: string;
  /** `false` runs it at once, with no question. */
  ask?: boolean;
  /** `danger` draws its button red, among the others. */
  tone?: 'danger';
  /** Put it in the danger zone, apart from the other actions. */
  danger?: boolean;
  /** Offered only on a row that meets it: a test of a field, or tests joined by all, any and not. */
  when?: Condition;
  effect: OperationEffect;
}

/** One kind of a list of a definition. */
export interface DefinitionKind {
  name: string;
  title: string;
  description?: string;
  icon?: string;
  /** One emoji a client draws, before `icon`. */
  emoji?: string;
  /** The fields of a row, as JSON Schema with `enumLabels`. */
  schema: Record<string, unknown>;
  /** Where the rows are kept. Only `managed`, by the host. */
  storage?: { type?: 'managed'; timestamps?: boolean };
  operations?: DefinitionOperation[];
}

/** One list of a definition: what `ListDeclaration` holds, without the name the host derives. */
export interface DefinitionList {
  name: string;
  title: string;
  description?: string;
  icon?: string;
  /** One emoji a client draws, before `icon`. */
  emoji?: string;
  filters?: { field: string; type: 'enum' | 'boolean' }[];
  search?: string[];
  sorts?: string[];
  defaultSort?: string;
  display?: Record<string, unknown>;
  open?: { kind: 'detail' | 'session'; field?: string };
  kinds: DefinitionKind[];
}

/** One definition: the document a person or an agent writes. */
export interface CollectionDefinition {
  version: typeof DEFINITION_VERSION;
  name: string;
  title: string;
  description?: string;
  icon?: string;
  /** One emoji a client draws, before `icon`. */
  emoji?: string;
  lists: DefinitionList[];
}

/** What the host names the list `list` of definition `definition`, and its channel. */
export const listNameOf = (definition: string, list: string): string =>
  list === definition ? `${COLLECTION_PREFIX}${definition}` : `${COLLECTION_PREFIX}${definition}-${list}`;

/** The channel scheme of a list made from a definition. */
export const channelOf = (listName: string): string => `x-ahpd-${listName}`;

/** The field names a kind has: its schema's properties, and its timestamps when it keeps them. */
export const fieldsOf = (kind: DefinitionKind): string[] => [
  ...Object.keys((kind.schema.properties ?? {}) as Record<string, unknown>),
  ...(kind.storage?.timestamps === true ? TIMESTAMP_FIELDS : []),
];

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const MAX_LISTS = 8;
const MAX_KINDS = 8;
const MAX_FIELDS = 60;
const MAX_OPERATIONS = 16;
const MAX_BYTES = 64 * 1024;
const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);

const text = (object: Record<string, unknown>, member: string, where: string, required: boolean): void => {
  const held = object[member];
  if (held === undefined && !required) return;
  if (typeof held !== 'string' || held.trim() === '') throw new Error(`${where}: ${member} must be a non-empty string${required ? '' : ', or absent'}`);
};

const slug = (value: unknown, where: string): string => {
  if (typeof value !== 'string' || !isRecordSlug(value)) throw new Error(`${where}: the name must be a slug (lowercase letters, digits and dashes, starting with a letter)`);
  return value;
};

/** Whether a schema holds a secret field. The managed store keeps rows as plain records, so one is refused. */
const holdsSecret = (schema: unknown): boolean => {
  if (Array.isArray(schema)) return schema.some(holdsSecret);
  if (!isObject(schema)) return false;
  if (schema.format === 'secret' || schema.writeOnly === true) return true;
  return Object.values(schema).some(holdsSecret);
};

const checkSchema = (kind: Record<string, unknown>, where: string): string[] => {
  const schema = kind.schema;
  if (!isObject(schema) || schema.type !== 'object' || !isObject(schema.properties)) {
    throw new Error(`${where}: schema must be an object schema with properties`);
  }
  const names = Object.keys(schema.properties);
  if (names.length === 0 || names.length > MAX_FIELDS) throw new Error(`${where}: schema must have between 1 and ${String(MAX_FIELDS)} properties`);
  for (const name of names) {
    if (name.trim() === '' || name !== name.trim() || name.includes('/') || name.includes('.') || FORBIDDEN.has(name) || name === 'id') {
      throw new Error(`${where}: ${name} is not a usable field name`);
    }
    if (!isObject(schema.properties[name])) throw new Error(`${where}: property ${name} must be a JSON Schema object`);
  }
  if (holdsSecret(schema)) throw new Error(`${where}: a secret field is not kept by a managed collection`);
  if (schema.required !== undefined && (!Array.isArray(schema.required) || schema.required.some((one) => typeof one !== 'string' || !names.includes(one)))) {
    throw new Error(`${where}: required must name properties of the schema`);
  }
  return names;
};

const checkOperation = (held: unknown, fields: readonly string[], types: Readonly<Record<string, unknown>>, where: string): void => {
  if (!isObject(held)) throw new Error(`${where}: an operation must be an object`);
  const id = slug(held.id, where);
  if (RESERVED_OPERATIONS.has(id)) throw new Error(`${where}: ${id} is an id the host serves for every kind`);
  const here = `${where} operation ${id}`;
  for (const member of ['label', 'description', 'icon', 'confirmation']) text(held, member, here, false);
  for (const member of ['ask', 'danger']) {
    if (held[member] !== undefined && typeof held[member] !== 'boolean') throw new Error(`${here}: ${member} must be true or false`);
  }
  if (held.tone !== undefined && held.tone !== 'danger') throw new Error(`${here}: tone must be danger, or absent`);
  if (held.input !== undefined && (!isObject(held.input) || holdsSecret(held.input))) throw new Error(`${here}: input must be a JSON Schema object with no secret`);
  if (held.when !== undefined) {
    checkCondition(held.when, fields, types, here);
  }
  const effect = held.effect;
  if (!isObject(effect)) throw new Error(`${here}: effect is required`);
  if (effect.type === 'remove') return;
  if (effect.type !== 'update' || !isObject(effect.values) || Object.keys(effect.values).length === 0) {
    throw new Error(`${here}: effect must be remove, or update with values`);
  }
  const inputs = isObject(held.input) && isObject(held.input.properties) ? Object.keys(held.input.properties) : [];
  for (const [field, value] of Object.entries(effect.values)) {
    if (!fields.includes(field) || TIMESTAMP_FIELDS.includes(field)) throw new Error(`${here}: effect sets ${field}, which is not a field of the kind a person may set`);
    if (isObject(value)) {
      const keys = Object.keys(value);
      if (keys.length === 1 && keys[0] === '$now' && value.$now === true) continue;
      if (keys.length === 1 && keys[0] === '$input' && typeof value.$input === 'string' && inputs.includes(value.$input)) continue;
      throw new Error(`${here}: the value of ${field} must be a literal, { "$now": true } or { "$input": <a field of input> }`);
    }
    if (!(value === null || ['string', 'number', 'boolean'].includes(typeof value))) throw new Error(`${here}: the value of ${field} must be a literal`);
  }
};

/**
 * Check one definition and answer it, or throw with the first rule it breaks.
 *
 * It checks the form only. Whether a derived name is free is the caller's,
 * because only the host knows the lists and channels that exist.
 */
export const checkDefinition = (value: unknown): CollectionDefinition => {
  if (!isObject(value)) throw new Error('a definition must be an object');
  if (JSON.stringify(value).length > MAX_BYTES) throw new Error(`a definition must be under ${String(MAX_BYTES / 1024)} KiB`);
  if (value.version !== DEFINITION_VERSION) throw new Error(`version must be ${String(DEFINITION_VERSION)}`);
  const name = slug(value.name, 'definition');
  text(value, 'title', 'definition', true);
  for (const member of ['description', 'icon']) text(value, member, 'definition', false);
  checkEmoji(value, 'emoji', 'definition');
  if (!Array.isArray(value.lists) || value.lists.length === 0 || value.lists.length > MAX_LISTS) {
    throw new Error(`definition ${name}: lists must hold between 1 and ${String(MAX_LISTS)} lists`);
  }
  const seenLists = new Set<string>();
  const seenKinds = new Set<string>();
  for (const held of value.lists as unknown[]) {
    if (!isObject(held)) throw new Error(`definition ${name}: a list must be an object`);
    const listName = slug(held.name, `definition ${name}`);
    const where = `list ${listName}`;
    if (seenLists.has(listName)) throw new Error(`definition ${name}: two lists are named ${listName}`);
    seenLists.add(listName);
    if (!isRecordSlug(listNameOf(name, listName))) throw new Error(`${where}: ${listNameOf(name, listName)} is longer than a slug may be`);
    text(held, 'title', where, true);
    for (const member of ['description', 'icon']) text(held, member, where, false);
    checkEmoji(held, 'emoji', where);
    if (!Array.isArray(held.kinds) || held.kinds.length === 0 || held.kinds.length > MAX_KINDS) {
      throw new Error(`${where}: kinds must hold between 1 and ${String(MAX_KINDS)} kinds`);
    }
    const every: string[][] = [];
    for (const kind of held.kinds as unknown[]) {
      if (!isObject(kind)) throw new Error(`${where}: a kind must be an object`);
      const kindName = slug(kind.name, where);
      const here = `${where} kind ${kindName}`;
      if (seenKinds.has(kindName)) throw new Error(`definition ${name}: two kinds are named ${kindName}; a kind name is unique in a definition`);
      seenKinds.add(kindName);
      text(kind, 'title', here, true);
      for (const member of ['description', 'icon']) text(kind, member, here, false);
      checkEmoji(kind, 'emoji', here);
      const fields = checkSchema(kind, here);
      if (kind.storage !== undefined) {
        if (!isObject(kind.storage) || (kind.storage.type !== undefined && kind.storage.type !== 'managed') || (kind.storage.timestamps !== undefined && typeof kind.storage.timestamps !== 'boolean')) {
          throw new Error(`${here}: storage must be { "type": "managed" }, with timestamps true or false`);
        }
      }
      const all = [...fields, ...(isObject(kind.storage) && kind.storage.timestamps === true ? TIMESTAMP_FIELDS : [])];
      every.push(all);
      if (kind.operations !== undefined) {
        if (!Array.isArray(kind.operations) || kind.operations.length > MAX_OPERATIONS) throw new Error(`${here}: operations must be a list of at most ${String(MAX_OPERATIONS)}`);
        const seen = new Set<string>();
        for (const operation of kind.operations as unknown[]) {
          checkOperation(operation, all, (kind.schema as { properties: Record<string, unknown> }).properties, here);
          const id = (operation as Record<string, unknown>).id as string;
          if (seen.has(id)) throw new Error(`${here}: two operations are named ${id}`);
          seen.add(id);
        }
      }
    }
    const everyKindHas = (field: string): boolean => every.some((fields) => fields.includes(field));
    for (const member of ['search', 'sorts'] as const) {
      const fields = held[member];
      if (fields === undefined) continue;
      if (!Array.isArray(fields) || fields.some((one) => typeof one !== 'string' || !everyKindHas(one))) {
        throw new Error(`${where}: ${member} must name fields that a kind of the list has`);
      }
    }
    if (held.filters !== undefined) {
      if (!Array.isArray(held.filters)) throw new Error(`${where}: filters must be a list`);
      for (const filter of held.filters as unknown[]) {
        if (!isObject(filter) || typeof filter.field !== 'string' || !everyKindHas(filter.field) || (filter.type !== 'enum' && filter.type !== 'boolean')) {
          throw new Error(`${where}: a filter must be { field, type: "enum" | "boolean" } over a field of a kind`);
        }
      }
    }
    if (held.display !== undefined) {
      if (!isObject(held.display)) throw new Error(`${where}: display must be an object`);
      for (const member of ['title', 'subtitle', 'timestamp', 'badge', 'counter', 'icon']) {
        const field = held.display[member];
        if (field !== undefined && (typeof field !== 'string' || !everyKindHas(field))) throw new Error(`${where}: display.${member} must name a field of a kind`);
      }
    }
  }
  return value as unknown as CollectionDefinition;
};

const str = (title: string, more: Record<string, unknown> = {}): Record<string, unknown> => ({ type: 'string', title, ...more });
const words = (title: string, description?: string): Record<string, unknown> => ({ type: 'array', title, ...(description === undefined ? {} : { description }), items: { type: 'string' } });

/**
 * The JSON Schema of a list as a form draws it.
 *
 * The one free-form part is a kind's `schema`, which is itself a JSON Schema
 * for the fields of a row. Everything else is a field with a type, so a client
 * draws a form for it and an agent reads what it may write.
 */
export const LIST_FORM_SCHEMA: Record<string, unknown> = {
  type: 'object',
  required: ['name', 'title', 'kinds'],
  properties: {
    name: str('Name', { description: 'A slug, unique in the collection.', pattern: '^[a-z][a-z0-9-]{0,39}$' }),
    title: str('Title'),
    description: str('Description'),
    icon: str('Icon'),
    emoji: str('Emoji', { description: 'One emoji a client draws for the list, before the icon.' }),
    filters: {
      type: 'array',
      title: 'Filters',
      items: {
        type: 'object',
        required: ['field', 'type'],
        properties: {
          field: str('Field'),
          type: { enum: ['enum', 'boolean'], enumLabels: ['A choice', 'Yes or no'], title: 'Type' },
        },
      },
    },
    search: words('Search fields', 'Fields a free-text search reads.'),
    sorts: words('Sort fields', 'Fields a person may sort by.'),
    defaultSort: str('Default sort', { description: 'A sort field, with - in front for descending.' }),
    display: {
      type: 'object',
      title: 'Display',
      properties: {
        placement: { enum: ['primary', 'secondary', 'manage', 'hidden'], enumLabels: ['Top of the bar', 'Bottom of the bar', 'Manage menu', 'No shortcut'], title: 'Shortcut' },
        title: str('Title field'),
        subtitle: str('Subtitle field'),
        badge: str('Badge field'),
        counter: str('Counter field'),
        timestamp: str('Time field'),
        icon: str('Icon field'),
        meta: words('More fields'),
      },
    },
    kinds: {
      type: 'array',
      title: 'Kinds',
      minItems: 1,
      items: {
        type: 'object',
        required: ['name', 'title', 'schema'],
        properties: {
          name: str('Name', { description: 'A slug, unique in the collection.', pattern: '^[a-z][a-z0-9-]{0,39}$' }),
          title: str('Title'),
          description: str('Description'),
          icon: str('Icon'),
          emoji: str('Emoji', { description: 'One emoji a client draws for the kind, before the icon.' }),
          storage: {
            type: 'object',
            title: 'Storage',
            properties: { timestamps: { type: 'boolean', title: 'Keep created and updated times', default: true } },
          },
          schema: { type: 'object', title: 'Fields', description: 'A JSON Schema with the properties a row holds.' },
          operations: {
            type: 'array',
            title: 'Operations',
            items: {
              type: 'object',
              required: ['id', 'effect'],
              properties: {
                id: str('Id', { pattern: '^[a-z][a-z0-9-]{0,39}$' }),
                label: str('Label'),
                description: str('Description'),
                icon: str('Icon'),
                confirmation: str('Question', { description: 'The words of the question asked before it runs. It changes the words and nothing else.' }),
                ask: { type: 'boolean', title: 'Ask before running', default: true },
                tone: { enum: ['danger'], enumLabels: ['Red'], title: 'Button colour', description: 'Red draws its button red, among the others.' },
                danger: { type: 'boolean', title: 'Danger zone', description: 'Put it in the danger zone, apart from the other actions. Use it for what removes something.', default: false },
                when: {
                  type: 'object',
                  title: 'Offered when',
                  description: 'One test, { "field": "status", "equals": "seed" }, with equals, notEquals, in, notIn, exists, gt, gte, lt or lte; or { "all": [...] }, { "any": [...] }, { "not": {...} } to join tests.',
                },
                effect: {
                  type: 'object',
                  title: 'Effect',
                  required: ['type'],
                  properties: {
                    type: { enum: ['update', 'remove'], enumLabels: ['Set fields', 'Remove the row'], title: 'Does' },
                    values: { type: 'object', title: 'Values', description: 'Field names with a value, { "$now": true } or { "$input": "<input field>" }.' },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
};
