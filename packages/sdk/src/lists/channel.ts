/**
 * One list a plugin declared, served as a channel, and its rows as a scheme.
 *
 * The host keeps the list's structure - the joined declaration and its kinds -
 * and no row: a snapshot asks every kind that takes part for its rows, merges
 * them in the order asked, and adds each row's `kind` and `operations`. A row
 * reads alone at `<name>://<id>`, from the kind that answers it.
 *
 * A subscriber may watch the plain channel or a query of it, such as
 * `x-ahpd-todos://?done=false`. The channel keeps the ids it last sent to each
 * URI it served, so when a kind says a row changed the host reads that row
 * once, tests it against each watched query, and sends each URI `added`,
 * `changed` or `removed` as the row entered, stayed in or left it.
 *
 * Its operations are each kind's create, update and remove and the kind's own,
 * built by `kindOperations`. `x-ahpd/invokeOperation` checks the grant, the
 * target and the input against the schema; the channel hands the call to the
 * kind's `invoke` with the row it read.
 */

import { canForRow, canSomeFor, groupOf, isUnscopedGrant } from '../access/users.js';
import { refusalReason } from '../host/gate.js';
import { kindOffers, kindOperations, type OperationRelayContext } from '../kinds/operations.js';
import { HOST_CATALOGS, translated, type Catalogs } from '../i18n.js';
import { processUri, type ProcessesServing } from './processes.js';
import { absentResource, asFile } from '../resources/records.js';
import { INTERNAL_ERROR, INVALID_PARAMS, RpcError } from '../rpc.js';
import { ownerOfPrincipal, reason } from '../utils/values.js';
import type { ConnectorOwner } from '../types/connectors.js';
import type { RuntimeStateChangedEvent } from '../types/events.js';
import type { ChannelOperation, KindOperation, Operation, OperationStatus } from '../types/kinds.js';
import type { ListFieldRow, ListInstance, ListQuery, ListRow, OperationCaller, ProcessLifecycle, RuntimeState, RuntimeStatus, ServedList, ServedListFields, ServedListKind, ServedListOperation } from '../types/lists.js';
import {
  asOwner,
  atPath,
  checkedAtPaths,
  commitSecretJournal,
  forgetAll,
  hasParentAt,
  moveSecrets,
  ownerAllows,
  refuseOwner,
  rollbackSecretJournal,
  secretPaths,
  writeOnlyHeld,
  type MoveSecretsJournal,
  type SecretRules,
} from '../channels/owners.js';
import type { PluginChannel, ServedChannel } from '../types/plugin.js';
import type { Read, ResourceProvider } from '../types/resources.js';
import type { Owner } from '../types/usage.js';
import type { Grant, Principal } from '../types/users.js';
import type { Vault } from '../types/vault.js';

/** Full definition of a row's own operation, matching the shape advertised on `kinds[kind].operations`. */
export type ServedRowOperation = Omit<ChannelOperation, 'status' | 'error'>;

/** One row as a client reads it: the kind's row, with its kind, its operations and the call running on it. */
export interface ServedRow extends ListRow {
  kind: string;
  operations: string[];
  /** Full definitions for operations specific to this row (each id is also listed in `operations`). */
  rowOperations?: ServedRowOperation[];
  operation?: { id: string; status: OperationStatus; error?: string };
  /** For a row of a runtime kind exposing processes, its linked process URI and lifecycle. */
  process?: { uri: string; lifecycle?: ProcessLifecycle };
  /** For a row of a runtime kind, its current live status. */
  live?: { status: RuntimeStatus };
}

/** Operation ids owned by the host for every list kind, which no row operation may take. */
const RESERVED_ROW_OPERATIONS = new Set(['create', 'update', 'remove', 'start', 'stop']);
/** Grant operation words that represent groups or wildcards rather than a concrete operation. */
const GRANT_GROUPS = new Set(['read', 'write', '*']);

/** What `listChannel` builds: the channel the fold serves, the scheme of one row, and how a later fold hands it the list again. */
export interface ListServing {
  served: ServedChannel;
  provider: ResourceProvider;
  /**
   * Serve the list as a later fold joined it, keeping the channel, the
   * provider and what each watched URI was sent: a host refuses a live fold
   * that moves a resource scheme, and a subscriber keeps its view.
   */
  update(
    list: ServedList,
    onStateChanged?: (event: RuntimeStateChangedEvent) => void,
    vault?: () => Vault | undefined,
  ): void;
  /** Stop active rows of runtime kinds that opted into `stopOnClose: true`, as the host closes. */
  close(): Promise<void>;
}

/** The query a list URI asks, checked against what the list declares. */
const queryOf = (list: ServedList, uri: string): ListQuery => {
  const at = uri.indexOf('?');
  const params = new URLSearchParams(at < 0 ? '' : uri.slice(at + 1));
  const query: ListQuery = { filters: {} };
  for (const [key, value] of params) {
    if (key === 'sort') {
      const field = value.startsWith('-') ? value.slice(1) : value;
      if (!(list.sorts ?? []).includes(field)) throw new RpcError(INVALID_PARAMS, `${list.channel}:// sorts by ${(list.sorts ?? []).join(', ') || 'nothing'}, not ${field}`);
      query.sort = value;
      continue;
    }
    if (key === 'instance') {
      if (list.instances !== true) throw new RpcError(INVALID_PARAMS, `${list.channel}:// has no instances`);
      query.instances = value.split(',').filter((one) => one !== '');
      continue;
    }
    if (key === 'search') {
      if ((list.search ?? []).length === 0) throw new RpcError(INVALID_PARAMS, `${list.channel}:// takes no search`);
      query.search = value;
      continue;
    }
    if (!(list.filters ?? []).some((one) => one.field === key)) {
      throw new RpcError(INVALID_PARAMS, `${list.channel}:// has no filter ${key}; it filters by ${(list.filters ?? []).map((one) => one.field).join(', ') || 'nothing'}`);
    }
    query.filters[key] = value.split(',').filter((one) => one !== '');
  }
  return query;
};

/** The fields a kind's schema (or plugin-added fields) marks `x-ahpd-live`, which what runs sets and no form writes. */
const liveFields = (kind: ServedListKind, extra: readonly string[] = []): string[] => {
  const properties = kind.schema['properties'];
  const own = typeof properties !== 'object' || properties === null
    ? []
    : Object.entries(properties as Record<string, unknown>)
      .filter(([, field]) => typeof field === 'object' && field !== null && (field as Record<string, unknown>)['x-ahpd-live'] === true)
      .map(([name]) => name);
  return extra.length === 0 ? own : [...new Set([...own, ...extra])];
};

/** The schema of one field of a schema, or nothing when it has no such field. */
const fieldOf = (schema: Record<string, unknown>, field: string): Record<string, unknown> | undefined => {
  const properties = schema['properties'];
  if (typeof properties !== 'object' || properties === null) return undefined;
  const held = (properties as Record<string, unknown>)[field];
  return typeof held === 'object' && held !== null ? held as Record<string, unknown> : undefined;
};

/** Whether a kind takes part in a query: it has each filter's field with the filter's type, a search field, and the field asked to sort by. */
const takesPart = (list: ServedList, schema: Record<string, unknown>, query: ListQuery): boolean => {
  for (const field of Object.keys(query.filters)) {
    const prop = fieldOf(schema, field);
    const type = list.filters?.find((one) => one.field === field)?.type;
    if (prop === undefined) return false;
    if (type === 'enum' && !Array.isArray(prop['enum'])) return false;
    if (type === 'boolean' && prop['type'] !== 'boolean') return false;
  }
  if (query.search !== undefined && !(list.search ?? []).some((field) => fieldOf(schema, field) !== undefined)) return false;
  if (query.sort !== undefined && fieldOf(schema, query.sort.replace(/^-/, '')) === undefined) return false;
  return true;
};

/** Whether one row of a kind that takes part matches a query: each filter's values, and the search as text. */
const matches = (list: ServedList, row: ListRow, query: ListQuery): boolean => {
  if (query.instances !== undefined && query.instances.length > 0 && !query.instances.includes(row.instance ?? '')) return false;
  for (const [field, values] of Object.entries(query.filters)) {
    if (values.length === 0) continue;
    if (!values.includes(String(row.record[field]))) return false;
  }
  if (query.search !== undefined && query.search !== '') {
    const text = query.search.toLowerCase();
    const found = (list.search ?? []).some((field) => {
      const value = row.record[field];
      return value !== undefined && value !== null && String(value).toLowerCase().includes(text);
    });
    if (!found) return false;
  }
  return true;
};

/** Order two values of one field: numbers by size, anything else as text; a missing value goes last. */
const compare = (left: unknown, right: unknown): number => {
  if (left === undefined || left === null) return right === undefined || right === null ? 0 : 1;
  if (right === undefined || right === null) return -1;
  if (typeof left === 'number' && typeof right === 'number') return left - right;
  return String(left).localeCompare(String(right));
};

/**
 * Serve one folded list: its channel, with the snapshot, the operations and
 * the live actions, and the scheme of one row.
 *
 * `onProblem` is told of a kind that throws while it answers rows, with the
 * plugin that registered it; its rows are left out and the others answered.
 */
export function listChannel(
  initial: ServedList,
  onProblem: (message: string) => void = () => {},
  processes?: ProcessesServing,
  initialOnStateChanged?: (event: RuntimeStateChangedEvent) => void,
  initialVault?: () => Vault | undefined,
): ListServing {
  let list = initial;
  let onStateChanged = initialOnStateChanged;
  let getVault = initialVault;
  const scheme = list.channel;
  const root = `${scheme}://`;
  const kinds = (): ServedListKind[] => Object.values(list.kinds);

  /** Say what a kind failed at, on its plugin's row and in the host's own report. */
  const warn = (kind: ServedListKind, line: string): void => {
    kind.problem?.(line);
    onProblem(`plugin ${kind.by}: ${line}`);
  };

  /** How a row is named in this list: `<instance>/<id>` in a list with instances, else its id. */
  const keyOf = (row: ListRow): string => (row.instance === undefined ? row.id : `${row.instance}/${row.id}`);
  /** The instance and the id a key names. */
  const partsOf = (key: string): { instance: string | undefined; id: string } => {
    if (list.instances !== true) return { instance: undefined, id: key };
    const at = key.indexOf('/');
    return at < 0 ? { instance: '', id: key } : { instance: key.slice(0, at), id: key.slice(at + 1) };
  };
  /**
   * Whether a reader may read an instance, by the rule connectors are read by:
   * their own, their teams', and the host's to anyone who reads the list. An
   * instance with no owner is read by whoever reads the list.
   */
  const mayRead = (instance: ListInstance | undefined, reader: Principal | undefined): boolean =>
    instance?.owner === undefined ? true : ownerAllows(list.name, asOwner(instance.owner), reader);
  /** Secret rules for this list, reusing `owners.ts` (`host:<list>/<row>/<path>` or owned instance scope). */
  const secretRules = (): SecretRules => ({
    subject: list.name,
    words: { possessive: `A ${list.name}'s`, host: `host ${list.name}` },
    nested: true,
  });
  /** Validate and return dynamic secret paths from `kind.secretPaths(record)`, failing closed on bad output. */
  const extraSecretPaths = (kind: ServedListKind, record: Record<string, unknown>): string[] => {
    if (kind.secretPaths === undefined) return [];
    let raw: unknown;
    try {
      raw = kind.secretPaths(record);
    } catch (error) {
      throw new RpcError(INTERNAL_ERROR, `kind ${kind.name} secretPaths failed: ${reason(error)}`);
    }
    if (!Array.isArray(raw)) {
      throw new RpcError(INTERNAL_ERROR, `kind ${kind.name} secretPaths must return a list of dotted paths`);
    }
    const out: string[] = [];
    for (const one of raw) {
      if (typeof one !== 'string' || one === '' || /[\s\p{Cc}]/u.test(one) || one.split('.').some((part) => part === '')) {
        throw new RpcError(INTERNAL_ERROR, `kind ${kind.name} secretPaths returned invalid path ${JSON.stringify(one)}`);
      }
      out.push(one);
    }
    return out;
  };
  /**
   * All secret paths relevant to one write: schema-declared `secret: true` paths
   * plus `kind.secretPaths` from both the old and new record. On partial
   * targeted operations (not `create` or `update`), only paths whose parent
   * container (or top-level key) is present in `input` are included so
   * untouched secret sections are never deleted.
   */
  const rowSecretPaths = (
    kind: ServedListKind,
    schema: Record<string, unknown> | undefined,
    input: Record<string, unknown>,
    held: Record<string, unknown>,
    isWholeRecord: boolean,
  ): string[] => {
    const all = new Set<string>([
      ...(schema === undefined ? [] : secretPaths(schema, held, input)),
      ...extraSecretPaths(kind, held),
      ...extraSecretPaths(kind, input),
    ]);
    if (isWholeRecord) return [...all];
    return [...all].filter((path) => hasParentAt(input, path));
  };
  /** Check whether a candidate canonical row key has valid non-empty segments for this list. */
  const isValidRowKey = (key: unknown): key is string => {
    if (typeof key !== 'string' || key === '' || /[\s\p{Cc}:]/u.test(key)) return false;
    if (list.instances === true) {
      const segments = key.split('/');
      return segments.length === 2 && segments.every((s) => s !== '' && s !== '.' && s !== '..');
    }
    return !key.includes('/') && key !== '.' && key !== '..';
  };
  /** Resolve and validate the canonical row key for `create` before `invoke` runs. */
  const resolveRowKeyForCreate = (kind: ServedListKind, input: Record<string, unknown>, why: string): string => {
    if (kind.rowKey === undefined) {
      throw new RpcError(INVALID_PARAMS, `${list.name} kind ${kind.name} cannot ${why} without a rowKey hook`);
    }
    let key: unknown;
    try {
      key = kind.rowKey(input);
    } catch (error) {
      throw new RpcError(INVALID_PARAMS, `${list.name} kind ${kind.name} rowKey failed: ${reason(error)}`);
    }
    if (!isValidRowKey(key)) {
      throw new RpcError(INVALID_PARAMS, `${list.name} kind ${kind.name} returned no valid rowKey for create`);
    }
    if (list.instances === true) {
      const { instance } = partsOf(key);
      if (instance === undefined || kind.instances?.get(instance) === undefined) {
        throw new RpcError(INVALID_PARAMS, `No instance ${instance ?? ''} in list ${list.name}`);
      }
    }
    return key;
  };
  /** Whether `kind` has at least one person- or team-owned instance (requiring `rowKey` on non-root creates). */
  const hasOwnedInstance = (kind: ServedListKind): boolean =>
    list.instances === true
    && [...(kind.instances?.values() ?? [])].some((one) => one.owner !== undefined && one.owner !== 'host');
  /** The vault owner scope for a row key: its instance owner when set, otherwise `host`. */
  const secretOwnerOf = (kind: ServedListKind, key: string): ConnectorOwner => {
    if (list.instances !== true) return 'host';
    const { instance } = partsOf(key);
    const held = instance === undefined ? undefined : kind.instances?.get(instance);
    if (held === undefined) throw new RpcError(INVALID_PARAMS, `No instance ${instance ?? ''} in list ${list.name}`);
    if (held.owner === undefined) return 'host';
    const parsed = asOwner(held.owner);
    if (parsed === undefined) throw new RpcError(INVALID_PARAMS, `Instance ${instance} has invalid owner ${held.owner}`);
    return parsed;
  };
  /** Whether a reader may read one row by its canonical key (`<id>` or `<instance>/<id>`). */
  const mayReadRow = (key: string, reader: Principal | undefined): boolean =>
    reader === undefined || canForRow(reader, `${list.name}:get` as Grant, key);
  /** The instances of a kind a reader may read, among those a query asks for; one entry with no instance in a list without them. */
  const instancesOf = (kind: ServedListKind, reader: Principal | undefined, asked?: string[]): (ListInstance | undefined)[] => {
    if (list.instances !== true) return [undefined];
    return [...(kind.instances?.values() ?? [])]
      .filter((one) => mayRead(one, reader))
      .filter((one) => asked === undefined || asked.length === 0 || asked.includes(one.id));
  };

  /** How the last call of an operation on the list as a whole went, by its id. */
  const listed = new Map<string, { status: OperationStatus; error?: string }>();
  /** The call running on a row, or the last one that ran, by the row's id. */
  const running = new Map<string, { id: string; status: OperationStatus; error?: string }>();
  /** The ids last sent to each subscriber of each watched URI (`uri -> subKey -> Set<rowKey>`). */
  const shown = new Map<string, Map<string, Set<string>>>();
  const subKey = (client: string, reader: Principal | undefined): string => `${client}\0${reader?.id ?? ''}`;
  const shownFor = (uri: string, client: string, reader: Principal | undefined): Set<string> => {
    let bySub = shown.get(uri);
    if (bySub === undefined) {
      bySub = new Map();
      shown.set(uri, bySub);
    }
    const sk = subKey(client, reader);
    let ids = bySub.get(sk);
    if (ids === undefined) {
      ids = new Set();
      bySub.set(sk, ids);
    }
    return ids;
  };

  /** The operations other plugins added onto a kind. */
  const addedOnto = (kind: ServedListKind): ServedListOperation[] => (list.operations ?? []).filter((one) => one.onto?.includes(kind.name) === true);
  /** The operations other plugins added onto the list as a whole. */
  const addedOnList = (): ServedListOperation[] => (list.operations ?? []).filter((one) => one.kinds === undefined);
  /** The read-only live field sets other plugins added onto a kind. */
  const fieldsOnto = (kind: ServedListKind): ServedListFields[] =>
    (list.fields ?? []).filter((one) => (one.onto?.[kind.name]?.length ?? 0) > 0);
  /** The field names added onto a kind by other plugins. */
  const addedFieldNames = (kind: ServedListKind): string[] =>
    fieldsOnto(kind).flatMap((one) => one.onto?.[kind.name] ?? []);
  /** A kind's schema merged with read-only live fields added onto it, without mutating `kind.schema`. */
  const schemaFor = (kind: ServedListKind): Record<string, unknown> => {
    const providers = fieldsOnto(kind);
    if (providers.length === 0) return kind.schema;
    const existing = typeof kind.schema['properties'] === 'object' && kind.schema['properties'] !== null
      ? kind.schema['properties'] as Record<string, unknown>
      : {};
    const merged: Record<string, unknown> = { ...existing };
    for (const provider of providers) {
      const props = provider.schemas?.[kind.name];
      if (props === undefined) continue;
      for (const [name, propSchema] of Object.entries(props)) {
        if (!(name in merged)) merged[name] = propSchema;
      }
    }
    return { ...kind.schema, properties: merged };
  };
  /** Report a problem on a plugin that attached fields to this list, without breaking the list. */
  const warnFields = (provider: ServedListFields, line: string): void => {
    provider.problem?.(line);
    onProblem(`plugin ${provider.by}: ${line}`);
  };
  /**
   * Read plugin-added live fields in one batch per provider, passing only frozen
   * `{ id, instance?, kind }` references (never the stored record, `env`, secrets,
   * or reader). Undeclared keys are ignored, `undefined` values are omitted, and
   * thrown errors log a plugin warning without breaking the list.
   */
  const readAddedFieldsBatch = async (
    kind: ServedListKind,
    listRows: readonly ListRow[],
    instance: string | undefined,
  ): Promise<Map<string, Record<string, unknown>>> => {
    const out = new Map<string, Record<string, unknown>>();
    const providers = fieldsOnto(kind);
    if (providers.length === 0 || listRows.length === 0) return out;
    const refs: readonly ListFieldRow[] = Object.freeze(listRows.map((row) => Object.freeze({
      id: row.id,
      ...(row.instance === undefined ? {} : { instance: row.instance }),
      kind: kind.name,
    })));
    await Promise.all(providers.map(async (provider) => {
      const allowed = provider.onto?.[kind.name] ?? [];
      if (allowed.length === 0) return;
      let raw: unknown;
      try {
        raw = await provider.read(refs, instance);
      }
      catch (error) {
        warnFields(provider, `could not read added fields on ${list.name} kind ${kind.name}${instance === undefined ? '' : ` in ${instance}`}: ${reason(error)}`);
        return;
      }
      if (raw === undefined || raw === null || (typeof raw !== 'object' && !(raw instanceof Map)) || Array.isArray(raw)) {
        warnFields(provider, `returned invalid added fields map on ${list.name} kind ${kind.name}`);
        return;
      }
      for (const row of listRows) {
        const key = keyOf(row);
        let entry: unknown;
        if (raw instanceof Map) {
          entry = raw.has(key) ? raw.get(key) : raw.get(row.id);
        }
        else {
          const obj = raw as Record<string, unknown>;
          entry = Object.prototype.hasOwnProperty.call(obj, key)
            ? obj[key]
            : Object.prototype.hasOwnProperty.call(obj, row.id)
              ? obj[row.id]
              : undefined;
        }
        if (entry === undefined || entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue;
        const source = entry as Record<string, unknown>;
        let acc = out.get(row.id);
        for (const field of allowed) {
          if (!Object.prototype.hasOwnProperty.call(source, field)) continue;
          const value = source[field];
          if (value === undefined) continue;
          if (acc === undefined) {
            acc = {};
            out.set(row.id, acc);
          }
          if (!(field in acc)) acc[field] = value;
        }
      }
    }));
    return out;
  };
  /** Merge plugin-added live fields into a fresh copy of `row.record`, never clobbering existing fields. */
  const withAddedFields = (row: ListRow, added: Record<string, unknown> | undefined): ListRow => {
    if (added === undefined) return row;
    const entries = Object.entries(added).filter(([field, value]) => value !== undefined && !(field in row.record));
    if (entries.length === 0) return row;
    const record: Record<string, unknown> = { ...row.record };
    for (const [field, value] of entries) record[field] = value;
    return { ...row, record };
  };
  /** The last observed live status of each runtime row, by `<kind> <rowKey>`, to detect transitions. */
  const lastStatus = new Map<string, RuntimeStatus>();
  const RUNTIME_STATUSES = new Set<RuntimeStatus>(['running', 'starting', 'backoff', 'stopped', 'failed', 'completed', 'unreachable']);
  const RUNTIME_ACTIVE = new Set<RuntimeStatus>(['running', 'starting', 'backoff']);
  const RUNTIME_STARTABLE = new Set<RuntimeStatus>(['stopped', 'failed', 'completed']);
  const normalizeLive = (state: RuntimeState | undefined): RuntimeState => {
    if (state === undefined) return { status: 'stopped' };
    return RUNTIME_STATUSES.has(state.status) ? state : { status: 'unreachable' };
  };
  const lifecycleOfStatus = (status: RuntimeStatus): ProcessLifecycle | undefined => {
    if (status === 'running' || status === 'starting' || status === 'backoff') return 'running';
    if (status === 'stopped') return 'stopped';
    if (status === 'failed') return 'failed';
    if (status === 'completed') return 'completed';
    return undefined;
  };
  /** Record the observed live status of a runtime row and emit `runtime_state_changed` on transitions. */
  const observeLive = (kind: ServedListKind, row: ListRow, live: RuntimeState): void => {
    const key = `${kind.name} ${keyOf(row)}`;
    const previous = lastStatus.get(key);
    lastStatus.set(key, live.status);
    if (previous !== undefined && previous !== live.status) {
      onStateChanged?.({
        type: 'runtime_state_changed',
        list: list.name,
        channel: list.channel,
        kind: kind.name,
        id: row.id,
        ...(row.instance === undefined ? {} : { instance: row.instance }),
        previousStatus: previous,
        status: live.status,
      });
    }
  };
  /** Read live state for one row of a runtime kind, degrading thrown errors to `unreachable`. */
  const readLive = async (kind: ServedListKind, row: ListRow, record = true): Promise<RuntimeState | undefined> => {
    if (kind.class !== 'runtime' || kind.state === undefined) return undefined;
    let live: RuntimeState;
    try {
      live = normalizeLive(await kind.state(row));
    }
    catch (error) {
      warn(kind, `kind ${kind.name} could not read live state of ${list.name} ${keyOf(row)}: ${reason(error)}`);
      live = { status: 'unreachable' };
    }
    if (record) observeLive(kind, row, live);
    return live;
  };
  /** Read live state for a batch of runtime rows, using `states` when provided. */
  const readLiveBatch = async (
    kind: ServedListKind,
    listRows: readonly ListRow[],
    instance: string | undefined,
    record = true,
  ): Promise<Map<string, RuntimeState>> => {
    const out = new Map<string, RuntimeState>();
    if (kind.class !== 'runtime' || kind.state === undefined || listRows.length === 0) return out;
    if (kind.states !== undefined) {
      try {
        const batch = await kind.states(listRows, instance);
        for (const row of listRows) {
          const raw = batch instanceof Map ? batch.get(row.id) : batch[row.id];
          const live = normalizeLive(raw);
          out.set(row.id, live);
          if (record) observeLive(kind, row, live);
        }
      }
      catch (error) {
        warn(kind, `kind ${kind.name} could not read live state of ${list.name}${instance === undefined ? '' : ` in ${instance}`}: ${reason(error)}`);
        for (const row of listRows) {
          const live: RuntimeState = { status: 'unreachable' };
          out.set(row.id, live);
          if (record) observeLive(kind, row, live);
        }
      }
      return out;
    }
    await Promise.all(listRows.map(async (row) => {
      out.set(row.id, (await readLive(kind, row, record)) ?? { status: 'stopped' });
    }));
    return out;
  };
  /** Merge runtime live fields into a fresh copy of `row.record` for properties marked `x-ahpd-live: true`. */
  const withLiveFields = (kind: ServedListKind, row: ListRow, live: RuntimeState | undefined): ListRow => {
    if (live === undefined) return row;
    const allowed = liveFields(kind);
    if (allowed.length === 0) return row;
    const allowedSet = new Set(allowed);
    const record: Record<string, unknown> = { ...row.record };
    if (allowedSet.has('status')) record['status'] = live.status;
    if (live.fields !== undefined) {
      for (const [field, value] of Object.entries(live.fields)) {
        if (allowedSet.has(field) && value !== undefined) record[field] = value;
      }
    }
    return { ...row, record };
  };
  /** Whether a row satisfies query filters targeting `x-ahpd-live: true` fields (runtime or plugin-added). */
  const matchesLiveFilters = (kind: ServedListKind, row: ListRow, query: ListQuery): boolean => {
    const allowed = new Set(liveFields(kind, addedFieldNames(kind)));
    for (const [field, values] of Object.entries(query.filters)) {
      if (!allowed.has(field) || values.length === 0) continue;
      if (!values.includes(String(row.record[field]))) return false;
    }
    return true;
  };
  /** The host-owned start and stop a runtime kind offers, using its optional `controlGrant`. */
  const runtimeOperations = (grant?: Grant): KindOperation[] => [
    { id: 'start', label: 'Start', icon: 'play', ...(grant === undefined ? {} : { grant }) },
    { id: 'stop', label: 'Stop', icon: 'debug-stop', ...(grant === undefined ? {} : { grant }) },
  ];
  /** A kind with the operations added onto it beside its own. */
  const withAdded = (kind: ServedListKind): ServedListKind => {
    const added = addedOnto(kind);
    const runtime = kind.class === 'runtime' ? runtimeOperations(kind.controlGrant) : [];
    return added.length === 0 && runtime.length === 0 ? kind : { ...kind, operations: [...runtime, ...(kind.operations ?? []), ...added.map((one) => one.operation)] };
  };
  /** The operations one row offers now: a runtime row offers start/stop according to its live status. */
  const offersOf = (kind: ServedListKind, row: ListRow, live?: RuntimeState): string[] => {
    const ids = kindOffers(withAdded(kind), row.record, true);
    if (kind.class !== 'runtime') return ids;
    const current = live?.status ?? 'stopped';
    return ids.filter((one) => {
      if (one === `${kind.name}/start`) return RUNTIME_STARTABLE.has(current);
      if (one === `${kind.name}/stop`) return RUNTIME_ACTIVE.has(current);
      return true;
    });
  };

  const status = (id: string): { status: OperationStatus; error?: string } => listed.get(id) ?? { status: 'idle' };

  /** One operation added onto the list, as the list lists it. */
  const listOperation = (added: ServedListOperation): Operation => {
    const { operation } = added;
    const id = `${added.owner}/${operation.id}`;
    return {
      id,
      kind: added.owner,
      label: operation.label ?? operation.id,
      ...(operation.description === undefined ? {} : { description: operation.description }),
      ...(operation.icon === undefined ? {} : { icon: operation.icon }),
      ...(operation.input === undefined ? {} : { input: operation.input }),
      ...(operation.confirmation === undefined ? {} : { confirmation: operation.confirmation }),
      ...(operation.long === true ? { long: true } : {}),
      scopes: ['list'],
      grant: operation.grant ?? `${list.name}:put`,
      ...status(id),
    };
  };

  const operations = (): Operation[] => [
    ...kinds().flatMap((kind) => kindOperations(withAdded(kind), {
      subject: list.name,
      scope: list.name,
      status,
      update: true,
      words: kind.removeWords === undefined
        ? { confirmation: `Remove this ${kind.title.toLowerCase()}?` }
        : { confirmation: kind.removeWords.confirmation, removeLabel: kind.removeWords.label, ...(kind.removeWords.description === undefined ? {} : { remove: kind.removeWords.description }) },
    })),
    ...addedOnList().map(listOperation),
  ];

  /**
   * Read and validate the row-specific operations declared for `row`.
   *
   * Each entry must have a unique id that does not collide with reserved host
   * ids, kind-level operations or plugin-added operations, and must name an
   * explicit concrete grant under the list's own subject (`<list>:<operation>`).
   * Invalid entries are dropped and reported as plugin warnings without failing
   * the rest of the row or list.
   */
  const readRowOperations = async (kind: ServedListKind, row: ListRow): Promise<Operation[]> => {
    if (kind.rowOperations === undefined) return [];
    let raw: unknown;
    try {
      raw = await kind.rowOperations(row);
    }
    catch (error) {
      warn(kind, `kind ${kind.name} could not read row operations of ${list.name} ${keyOf(row)}: ${reason(error)}`);
      return [];
    }
    if (!Array.isArray(raw)) {
      warn(kind, `kind ${kind.name} returned non-array row operations for ${list.name} ${keyOf(row)}`);
      return [];
    }
    const blocked = new Set<string>([
      ...RESERVED_ROW_OPERATIONS,
      ...(kind.operations ?? []).map((one) => one.id),
      ...addedOnto(kind).map((one) => one.operation.id),
    ]);
    const seen = new Set<string>();
    const out: Operation[] = [];
    const drop = (id: string, why: string): void => {
      warn(kind, `kind ${kind.name} row operation ${id} on ${list.name} ${keyOf(row)} dropped: ${why}`);
    };
    for (const item of raw) {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) {
        drop('(invalid)', 'not an object');
        continue;
      }
      const entry = item as Record<string, unknown>;
      const id = typeof entry.id === 'string' && entry.id.trim() !== '' && !entry.id.includes('/') ? entry.id : undefined;
      if (id === undefined) {
        drop(String(entry.id ?? '(no id)'), 'id must be a non-empty string with no /');
        continue;
      }
      if (blocked.has(id)) {
        drop(id, 'collides with a reserved, kind-level or added operation');
        continue;
      }
      if (seen.has(id)) {
        drop(id, 'duplicate operation id on this row');
        continue;
      }
      seen.add(id);
      let bad: string | undefined;
      for (const field of ['label', 'description', 'icon', 'confirmation'] as const) {
        if (entry[field] !== undefined && typeof entry[field] !== 'string') {
          bad = `${field} must be a string`;
          break;
        }
      }
      if (bad === undefined && entry.input !== undefined && (typeof entry.input !== 'object' || entry.input === null || Array.isArray(entry.input))) {
        bad = 'input must be a JSON Schema object';
      }
      if (bad === undefined && entry.long !== undefined && typeof entry.long !== 'boolean') {
        bad = 'long must be a boolean';
      }
      if (bad === undefined && entry.long === true && kind.processes === undefined) {
        bad = `long operation requires processes on kind ${kind.name}`;
      }
      if (bad === undefined && entry.offered !== undefined && typeof entry.offered !== 'function') {
        bad = 'offered must be a function';
      }
      const grant = entry.grant;
      if (bad === undefined) {
        if (typeof grant !== 'string' || !isUnscopedGrant(grant)) {
          bad = `grant is required and must be <${list.name}>:<operation>`;
        }
        else {
          const at = grant.indexOf(':');
          const subject = grant.slice(0, at);
          const opWord = grant.slice(at + 1);
          if (subject !== list.name || GRANT_GROUPS.has(opWord) || groupOf(subject, opWord) !== undefined) {
            bad = `grant must be a dedicated operation on ${list.name}, not a wildcard or read/write group operation (got ${grant})`;
          }
        }
      }
      if (bad !== undefined) {
        drop(id, bad);
        continue;
      }
      const offered = entry.offered as KindOperation['offered'];
      if (offered !== undefined) {
        let include = false;
        try { include = offered(row.record) === true; }
        catch (error) {
          drop(id, `offered threw: ${reason(error)}`);
          continue;
        }
        if (!include) continue;
      }
      out.push({
        id: `${kind.name}/${id}`,
        kind: kind.name,
        label: (entry.label as string | undefined) ?? id,
        ...(entry.description === undefined ? {} : { description: entry.description as string }),
        ...(entry.icon === undefined ? {} : { icon: entry.icon as string }),
        ...(entry.input === undefined ? {} : { input: entry.input as Record<string, unknown> }),
        ...(entry.confirmation === undefined ? {} : { confirmation: entry.confirmation as string }),
        ...(entry.long === true ? { long: true } : {}),
        scopes: [list.name],
        grant: grant as string,
        status: 'idle',
      });
    }
    return out;
  };

  /** One row as a client reads it. */
  const served = async (kind: ServedListKind, row: ListRow, live?: RuntimeState): Promise<ServedRow> => {
    const key = keyOf(row);
    const operation = running.get(key);
    const processId = kind.class === 'runtime' && kind.processes !== undefined && live?.processId !== undefined && live.processId !== '' ? live.processId : undefined;
    const processRef = processId === undefined ? undefined : (() => {
      const uri = processUri(list.channel, kind.name, processId);
      const lifecycle = processes?.lifecycleOf(uri) ?? lifecycleOfStatus(live!.status);
      return { uri, ...(lifecycle === undefined ? {} : { lifecycle }) };
    })();
    const ownOps = await readRowOperations(kind, row);
    const rowOps: ServedRowOperation[] = ownOps.map(({ status: _status, error: _error, kind: _kind, offered: _offered, ...rest }) => rest);
    return {
      id: row.id,
      ...(row.instance === undefined ? {} : { instance: row.instance }),
      kind: kind.name,
      ...(row.owner === undefined ? {} : { owner: row.owner }),
      record: writeOnlyHeld(kind.schema, row.record),
      operations: [...offersOf(kind, row, live), ...ownOps.map((one) => one.id)],
      ...(rowOps.length === 0 ? {} : { rowOperations: rowOps }),
      ...(operation === undefined ? {} : { operation }),
      ...(processRef === undefined ? {} : { process: processRef }),
      ...(kind.class === 'runtime' && live !== undefined ? { live: { status: live.status } } : {}),
    };
  };

  /** Every row a query asks for, from each kind that takes part, merged in the order asked. */
  const rowsOf = async (query: ListQuery, reader: Principal | undefined): Promise<ServedRow[]> => {
    const asked = kinds().filter((kind) => takesPart(list, schemaFor(kind), query))
      .flatMap((kind) => instancesOf(kind, reader, query.instances).map((instance) => ({ kind, instance })));
    const answers = await Promise.all(asked.map(async ({ kind, instance }) => {
      try {
        const listedRows = (await kind.rows.list(query, instance?.id, reader))
          .map((row) => (instance === undefined ? row : { ...row, instance: instance.id }))
          .filter((row) => mayReadRow(keyOf(row), reader));
        if (kind.class !== 'runtime') {
          const addedById = await readAddedFieldsBatch(kind, listedRows, instance?.id);
          return await Promise.all(listedRows
            .map((row) => withAddedFields(row, addedById.get(row.id)))
            .filter((row) => matchesLiveFilters(kind, row, query))
            .map((row) => served(kind, row)));
        }
        const [liveById, addedById] = await Promise.all([
          readLiveBatch(kind, listedRows, instance?.id),
          readAddedFieldsBatch(kind, listedRows, instance?.id),
        ]);
        return await Promise.all(listedRows
          .map((row) => {
            const live = liveById.get(row.id) ?? { status: 'stopped' };
            return { row: withAddedFields(withLiveFields(kind, row, live), addedById.get(row.id)), live };
          })
          .filter(({ row }) => matchesLiveFilters(kind, row, query))
          .map(({ row, live }) => served(kind, row, live)));
      }
      catch (error) {
        warn(kind, `kind ${kind.name} could not list its rows of ${list.name}${instance === undefined ? '' : ` in ${instance.id}`}: ${reason(error)}`);
        return [];
      }
    }));
    const rows = answers.flat();
    const sort = query.sort ?? list.defaultSort;
    if (sort === undefined) return rows;
    const field = sort.replace(/^-/, '');
    const way = sort.startsWith('-') ? -1 : 1;
    return rows.sort((left, right) => way * compare(left.record[field], right.record[field]));
  };

  /**
   * The kind that holds a row, and the row with its instance, by the row's
   * key, asked of each kind in turn; nothing when none does, or when the
   * reader may not read its instance.
   */
  const find = async (key: string, reader: Principal | undefined): Promise<{ kind: ServedListKind; row: ListRow; live?: RuntimeState } | undefined> => {
    const { instance, id } = partsOf(key);
    for (const kind of kinds()) {
      const held = instance === undefined ? undefined : kind.instances?.get(instance);
      if (instance !== undefined && (held === undefined || !mayRead(held, reader))) continue;
      let row: ListRow | undefined;
      try { row = await kind.rows.read(id, instance, reader); }
      catch (error) {
        warn(kind, `kind ${kind.name} could not read ${list.name} ${key}: ${reason(error)}`);
        continue;
      }
      if (row !== undefined) {
        const withInstance = instance === undefined ? row : { ...row, instance };
        const [live, addedById] = await Promise.all([
          readLive(kind, withInstance),
          readAddedFieldsBatch(kind, [withInstance], instance),
        ]);
        const enriched = withAddedFields(withLiveFields(kind, withInstance, live), addedById.get(withInstance.id));
        return { kind, row: enriched, ...(live === undefined ? {} : { live }) };
      }
    }
    return undefined;
  };

  const servedChannel: ServedChannel = {
    by: list.by,
    scheme,
    channel: undefined as unknown as PluginChannel,
  };

  /** Send one action to every subscriber of one URI, or to those who may read its instance. */
  const send = (uri: string, action: { type: string } & Record<string, unknown>, instance?: ListInstance): void => {
    servedChannel.publish?.(uri, action, instance === undefined ? {} : { visible: (reader) => mayRead(instance, reader) });
  };

  /**
   * The URIs a subscriber is on now. A URI nobody watches any more is
   * forgotten, and so is what was sent to a subscriber that left one URI while
   * others still watch it.
   */
  const watched = (): string[] => {
    for (const [uri, bySub] of [...shown]) {
      const subs = servedChannel.subscribers?.(uri) ?? [];
      if (subs.length === 0) {
        shown.delete(uri);
        continue;
      }
      const live = new Set(subs.map((one) => subKey(one.client, one.reader)));
      for (const key of [...bySub.keys()]) {
        if (!live.has(key)) bySub.delete(key);
      }
    }
    return [...shown.keys()];
  };

  /**
   * Read one row again and tell each subscriber of each watched URI what it
   * means for their view: `added` where it now belongs and is readable and was
   * not sent, `changed` where it was, `removed` where it was sent and no
   * longer belongs, is gone, or is no longer readable.
   */
  const changed = async (key: string): Promise<void> => {
    const found = await find(key, undefined);
    if (found === undefined) {
      for (const kind of kinds()) lastStatus.delete(`${kind.name} ${key}`);
    }
    const { instance, id } = partsOf(key);
    const held = instance === undefined ? undefined : found?.kind.instances?.get(instance);
    const readerAllowed = new Map<string, boolean>();
    let servedRow: ServedRow | undefined;
    for (const uri of watched()) {
      let query: ListQuery;
      try { query = queryOf(list, uri); }
      catch { continue; }
      const belongs = found !== undefined && takesPart(list, schemaFor(found.kind), query) && matches(list, found.row, query);
      for (const one of servedChannel.subscribers?.(uri) ?? []) {
        const ids = shownFor(uri, one.client, one.reader);
        let visible = belongs && mayRead(held, one.reader) && mayReadRow(key, one.reader);
        if (visible && one.reader !== undefined) {
          let ok = readerAllowed.get(one.reader.id);
          if (ok === undefined) {
            try { ok = (await found!.kind.rows.read(id, instance, one.reader)) !== undefined; }
            catch { ok = false; }
            readerAllowed.set(one.reader.id, ok);
          }
          visible = ok;
        }
        if (visible) {
          if (servedRow === undefined) servedRow = await served(found!.kind, found!.row, found!.live);
          const type = ids.has(key) ? 'changed' : 'added';
          ids.add(key);
          servedChannel.publish?.(
            uri,
            { type: `${scheme}/${type}`, ...servedRow },
            { to: one.client, visible: (reader) => reader?.id === one.reader?.id && mayRead(held, reader) && mayReadRow(key, reader) },
          );
        }
        else if (ids.has(key)) {
          ids.delete(key);
          servedChannel.publish?.(
            uri,
            { type: `${scheme}/removed`, id, ...(instance === undefined ? {} : { instance }) },
            { to: one.client, visible: (reader) => reader?.id === one.reader?.id },
          );
        }
      }
    }
  };

  /** The instances a reader may read, of every kind, as a snapshot lists them. */
  const instancesFor = (reader: Principal | undefined): { id: string; title: string; kind: string; owner?: string }[] =>
    list.instances !== true ? [] : kinds().flatMap((kind) => instancesOf(kind, reader).map((one) => ({ ...one!, kind: kind.name })));

  /**
   * An instance came or went: each watched URI is told the instances, and each
   * subscriber is sent `added` for each row of an instance that came, belongs
   * there, and is readable, or `removed` for each row it was sent of an
   * instance that went.
   */
  const instanceMoved = async (kind: ServedListKind, id: string, present: boolean): Promise<void> => {
    const instance = kind.instances?.get(id);
    for (const uri of watched()) {
      const subs = servedChannel.subscribers?.(uri) ?? [];
      // Each subscriber is told the instances they may read.
      for (const one of subs) {
        servedChannel.publish?.(uri, { type: `${scheme}/instances`, instances: instancesFor(one.reader) }, { to: one.client, visible: (reader) => reader?.id === one.reader?.id });
      }
      if (!present) {
        for (const one of subs) {
          const ids = shownFor(uri, one.client, one.reader);
          for (const key of [...ids]) {
            if (!key.startsWith(`${id}/`)) continue;
            ids.delete(key);
            servedChannel.publish?.(
              uri,
              { type: `${scheme}/removed`, id: key.slice(id.length + 1), instance: id },
              { to: one.client, visible: (reader) => reader?.id === one.reader?.id },
            );
          }
        }
        continue;
      }
      let query: ListQuery;
      try { query = queryOf(list, uri); }
      catch { continue; }
      if (instance === undefined || !takesPart(list, schemaFor(kind), query)) continue;
      if (query.instances !== undefined && query.instances.length > 0 && !query.instances.includes(id)) continue;
      let rows: ListRow[];
      try { rows = await kind.rows.list(query, id, undefined); }
      catch (error) {
        warn(kind, `kind ${kind.name} could not list its rows of ${list.name} in ${id}: ${reason(error)}`);
        continue;
      }
      const withInstance = rows.map((row) => ({ ...row, instance: id }));
      const [liveById, addedById] = await Promise.all([
        kind.class === 'runtime' ? readLiveBatch(kind, withInstance, id) : Promise.resolve(undefined),
        readAddedFieldsBatch(kind, withInstance, id),
      ]);
      const readerVisibleIds = new Map<string, Set<string>>();
      for (const one of subs) {
        if (one.reader === undefined || !mayRead(instance, one.reader) || readerVisibleIds.has(one.reader.id)) continue;
        try {
          const allowedRows = await kind.rows.list(query, id, one.reader);
          readerVisibleIds.set(one.reader.id, new Set(allowedRows.map((r) => r.id)));
        } catch {
          readerVisibleIds.set(one.reader.id, new Set());
        }
      }
      for (const row of withInstance) {
        const live = liveById?.get(row.id);
        const enriched = withAddedFields(withLiveFields(kind, row, live), addedById.get(row.id));
        if (!matchesLiveFilters(kind, enriched, query)) continue;
        const key = `${id}/${row.id}`;
        let servedRow: ServedRow | undefined;
        for (const one of subs) {
          if (!mayRead(instance, one.reader) || !mayReadRow(key, one.reader)) continue;
          if (one.reader !== undefined && !readerVisibleIds.get(one.reader.id)?.has(row.id)) continue;
          if (servedRow === undefined) servedRow = await served(kind, enriched, live);
          const ids = shownFor(uri, one.client, one.reader);
          const type = ids.has(key) ? 'changed' : 'added';
          ids.add(key);
          servedChannel.publish?.(
            uri,
            { type: `${scheme}/${type}`, ...servedRow },
            { to: one.client, visible: (reader) => reader?.id === one.reader?.id && mayRead(instance, reader) && mayReadRow(key, reader) },
          );
        }
      }
    }
  };

  /**
   * Re-evaluate every active subscriber of every watched URI after the host's
   * users directory changed, pushing `removed` for rows a reader lost access
   * to and `added` for rows they gained access to.
   */
  const reconcile = async (): Promise<void> => {
    for (const uri of watched()) {
      let query: ListQuery;
      try { query = queryOf(list, uri); }
      catch { continue; }
      const subs = servedChannel.subscribers?.(uri) ?? [];
      for (const one of subs) {
        if (one.reader === undefined) continue;
        const ids = shownFor(uri, one.client, one.reader);
        const currentRows = await rowsOf(query, one.reader);
        const next = new Set<string>();
        const byKey = new Map<string, ServedRow>();
        for (const row of currentRows) {
          const key = keyOf(row);
          next.add(key);
          byKey.set(key, row);
        }
        for (const key of [...ids]) {
          if (next.has(key)) continue;
          ids.delete(key);
          const { instance, id } = partsOf(key);
          servedChannel.publish?.(
            uri,
            { type: `${scheme}/removed`, id, ...(instance === undefined ? {} : { instance }) },
            { to: one.client, visible: (reader) => reader?.id === one.reader?.id },
          );
        }
        for (const [key, row] of byKey) {
          if (ids.has(key)) continue;
          ids.add(key);
          const { instance } = partsOf(key);
          const held = instance === undefined ? undefined : list.kinds[row.kind]?.instances?.get(instance);
          servedChannel.publish?.(
            uri,
            { type: `${scheme}/added`, ...row },
            { to: one.client, visible: (reader) => reader?.id === one.reader?.id && mayRead(held, reader) && mayReadRow(key, reader) },
          );
        }
      }
    }
  };

  /** Tell each watched URI what the list's operations are now. */
  const publishOperations = (): void => {
    const action = { type: `${scheme}/operations`, operations: operations() };
    for (const uri of watched()) send(uri, action);
  };

  /** Point each kind's `changed` at this channel. */
  const wire = (): void => {
    for (const kind of kinds()) {
      kind.changed = (instance, id) => {
        const key = list.instances === true && instance !== undefined ? `${instance}/${id}` : id;
        void changed(key).catch((error: unknown) => { onProblem(`list ${list.name} could not send ${key}: ${reason(error)}`); });
      };
      kind.acceptsInstances = list.instances === true;
      kind.instancesChanged = (id, present) => {
        void instanceMoved(kind, id, present).catch((error: unknown) => { onProblem(`list ${list.name} could not send instance ${id}: ${reason(error)}`); });
      };
      kind.processChanged = (id) => { processes?.changed(list.channel, kind.name, id); };
    }
    for (const added of list.operations ?? []) {
      added.processChanged = (id) => { processes?.changed(list.channel, added.owner, id); };
    }
    for (const added of list.fields ?? []) {
      added.changed = (instance, id) => {
        const key = list.instances === true && instance !== undefined ? `${instance}/${id}` : id;
        void changed(key).catch((error: unknown) => { onProblem(`list ${list.name} could not send ${key}: ${reason(error)}`); });
      };
    }
  };
  wire();

  /**
   * One operation in a reader's locale. A kind's create is its title and
   * description from its plugin's catalogs; update and remove are the host's
   * words at `operations.list`, with the kind's title in the question; a
   * kind's own operation and an added one are read at `operations.<id>` in
   * the catalogs of the plugin that wrote it. A word no catalog has stays
   * English.
   */
  const inLocale = (operation: Operation, locale: string | undefined, kind: ServedListKind | undefined, added: ServedListOperation | undefined): Operation => {
    if (locale === undefined) return operation;
    const name = operation.id.slice(operation.id.indexOf('/') + 1);
    const words = (path: readonly string[], catalogs: readonly (Catalogs | undefined)[]): Operation => ({
      ...operation,
      ...(operation.label === undefined ? {} : { label: translated([...path, 'label'], operation.label, locale, ...catalogs) }),
      ...(operation.description === undefined ? {} : { description: translated([...path, 'description'], operation.description, locale, ...catalogs) }),
      ...(operation.confirmation === undefined ? {} : { confirmation: translated([...path, 'confirmation'], operation.confirmation, locale, ...catalogs) }),
    });
    if (added !== undefined) return words(['operations', added.operation.id], [added.catalogs]);
    if (kind === undefined) return operation;
    const title = translated(['kinds', kind.name, 'title'], kind.title, locale, kind.catalogs);
    if (name === 'create') {
      const description = kind.description === undefined ? undefined : translated(['kinds', kind.name, 'description'], kind.description, locale, kind.catalogs);
      return { ...operation, label: title, ...(description === undefined ? {} : { description }) };
    }
    if (name === 'remove' && kind.removeWords !== undefined) return operation;
    if (name === 'update' || name === 'remove') {
      const said = words(['operations', 'list', name], [HOST_CATALOGS]);
      if (name !== 'remove') return said;
      const question = translated(['operations', 'list', 'remove', 'confirmation'], 'Remove this {kind}?', locale, HOST_CATALOGS);
      return { ...said, confirmation: question.replace('{kind}', title.toLowerCase()) };
    }
    return words(['operations', name], [kind.catalogs]);
  };

  /**
   * What runs an operation id: a kind's own, an operation a plugin added onto
   * that kind, or one added onto the list, by the part before the slash.
   */
  const operationOf = (operation: ChannelOperation): { kind?: ServedListKind; added?: ServedListOperation; name: string } => {
    const at = operation.id.indexOf('/');
    const prefix = operation.id.slice(0, at);
    const name = operation.id.slice(at + 1);
    const kind = list.kinds[prefix];
    if (kind !== undefined) {
      const added = addedOnto(kind).find((one) => one.operation.id === name);
      return added === undefined ? { kind, name } : { kind, added, name };
    }
    const added = addedOnList().find((one) => one.owner === prefix && one.operation.id === name);
    if (added === undefined) throw new RpcError(INVALID_PARAMS, `No kind ${prefix} in list ${list.name}`);
    return { added, name };
  };

  const channel: PluginChannel = {
    grant: `${list.name}:get` as Grant,
    authorize: async (_uri, reader) => canSomeFor(reader, `${list.name}:get` as Grant),
    left: (client) => {
      const prefix = `${client}\0`;
      for (const [uri, bySub] of shown) {
        for (const sk of [...bySub.keys()]) {
          if (sk.startsWith(prefix)) bySub.delete(sk);
        }
        if (bySub.size === 0) shown.delete(uri);
      }
    },
    reconcile,
    describe: () => ({
      title: list.title,
      ...(list.description === undefined ? {} : { description: list.description }),
      ...(list.icon === undefined ? {} : { icon: list.icon }),
      ...(list.emoji === undefined ? {} : { emoji: list.emoji }),
    }),
    listMeta: () => ({
      name: list.name,
      ...(list.filters === undefined || list.filters.length === 0 ? {} : { filters: list.filters }),
      ...(list.search === undefined || list.search.length === 0 ? {} : { search: list.search }),
      ...(list.sorts === undefined || list.sorts.length === 0 ? {} : { sorts: list.sorts }),
      ...(list.defaultSort === undefined ? {} : { defaultSort: list.defaultSort }),
      ...(list.display === undefined ? {} : { display: list.display }),
      ...(list.open === undefined ? {} : { open: list.open }),
    }),
    listOperations: (locale) => addedOnList().map((added) => inLocale(listOperation(added), locale, undefined, added))
      .map(({ status: _status, error: _error, kind: _kind, offered: _offered, ...rest }) => rest),
    kinds: (locale) => Object.fromEntries(kinds().map((kind) => {
      const description = kind.description === undefined ? undefined : translated(['kinds', kind.name, 'description'], kind.description, locale, kind.catalogs);
      return [kind.name, {
        title: translated(['kinds', kind.name, 'title'], kind.title, locale, kind.catalogs),
        ...(description === undefined ? {} : { description }),
        ...(kind.icon === undefined ? {} : { icon: kind.icon }),
        ...(kind.emoji === undefined ? {} : { emoji: kind.emoji }),
        schema: schemaFor(kind),
        operations: operations().filter((one) => one.kind === kind.name)
          .map((one) => inLocale(one, locale, kind, addedOnto(kind).find((added) => `${kind.name}/${added.operation.id}` === one.id)))
          .map(({ status: _status, error: _error, kind: _kind, offered: _offered, ...rest }) => rest),
      }];
    })),
    snapshot: async (uri, reader, client) => {
      const query = queryOf(list, uri);
      const records = await rowsOf(query, reader);
      let bySub = shown.get(uri);
      if (bySub === undefined) {
        bySub = new Map();
        shown.set(uri, bySub);
      }
      bySub.set(subKey(client, reader), new Set(records.map((one) => keyOf(one))));
      return { records, ...(list.instances === true ? { instances: instancesFor(reader) } : {}), operations: operations().filter((one) => one.scopes.includes('list')).map(({ id, status, error }) => ({ id, status, ...(error === undefined ? {} : { error }) })) };
    },
    operations: {
      operations: () => operations(),
      operation: async (operationId, target, reader) => {
        const shared = operations().find((one) => one.id === operationId);
        if (shared !== undefined) return shared;
        if (target === undefined) return undefined;
        const found = await find(target, reader);
        if (found === undefined) return undefined;
        const own = await readRowOperations(found.kind, found.row);
        return own.find((one) => one.id === operationId);
      },
      // A row this reader may not read is not held for them, as `offers` says too.
      holds: async (target, reader) => (await find(target, reader)) !== undefined,
      offers: async (target, operationId, reader) => {
        const found = await find(target, reader);
        if (found === undefined) return false;
        if (offersOf(found.kind, found.row, found.live).includes(operationId)) return true;
        const own = await readRowOperations(found.kind, found.row);
        return own.some((one) => one.id === operationId);
      },
      checkedInput: async (operation, target, input, reader) => {
        const { kind, added, name } = operationOf(operation);
        if (added !== undefined || kind === undefined || operation.input === undefined) return input;
        const found = target === undefined ? undefined : await find(target, reader);
        const held = found?.row.record ?? {};
        const fields = rowSecretPaths(kind, operation.input, input, held, name === 'create' || name === 'update');
        return fields.length === 0 ? input : checkedAtPaths(input, held, fields);
      },
      begin: (operationId, target) => {
        if (target === undefined) {
          listed.set(operationId, { status: 'running' });
          publishOperations();
          return;
        }
        running.set(target, { id: operationId, status: 'running' });
        void changed(target);
      },
      settle: (operationId, target, error) => {
        if (target === undefined) {
          listed.set(operationId, error === undefined ? { status: 'idle' } : { status: 'error', error });
          publishOperations();
          return;
        }
        running.set(target, { id: operationId, status: error === undefined ? 'idle' : 'error', ...(error === undefined ? {} : { error }) });
        void changed(target);
      },
      run: async (operation, target, input, reader, _client, owner?: Owner, relay?: OperationRelayContext) => {
        const { kind, added, name } = operationOf(operation);
        const found = target === undefined ? undefined : await find(target, reader);
        if (target !== undefined && found === undefined) throw absentResource(list.name, `${list.name}://${target}`);
        const callerOwner = owner ?? (reader === undefined ? undefined : ownerOfPrincipal(reader));
        const targetPlugin = added !== undefined ? added.by : kind!.by;
        const proof = callerOwner !== undefined ? relay?.mintProof?.(targetPlugin, callerOwner) : undefined;
        const caller: OperationCaller | undefined = reader === undefined && callerOwner === undefined
          ? undefined
          : Object.freeze({
            ...(callerOwner === undefined ? {} : { owner: callerOwner }),
            ...(relay?.actor === undefined ? {} : { actor: relay.actor }),
            ...(relay?.subject === undefined ? {} : { subject: relay.subject }),
            ...(relay?.delegationId === undefined ? {} : { delegationId: relay.delegationId }),
            ...(proof === undefined ? {} : { proof }),
            ...(reader === undefined ? {} : {
              id: reader.id,
              roles: Object.freeze([...reader.roles]),
              memberships: Object.freeze([...(reader.memberships ?? [])]),
              can: (grant: Grant) => reader.can(grant),
            }),
          });
        // An added operation runs the adding plugin's invoke, and its processes are that plugin's.
        if (added !== undefined) {
          if (added.operation.long === true && processes !== undefined) {
            return { process: processes.start(list, added.owner, async (work) => { await added.invoke(found?.row, input, work, caller); }, undefined, caller, operation.grant as Grant, target) };
          }
          await added.invoke(found?.row, input, undefined, caller);
          if (target === undefined) return {};
          const after = await find(target, reader);
          return after === undefined ? {} : await served(after.kind, after.row, after.live);
        }
        // A field the kind (or an attached field provider) says is live is never a form's to write.
        if ((name === 'create' || name === 'update') && input !== undefined) {
          const live = liveFields(kind!, addedFieldNames(kind!)).filter((field) => field in input);
          if (live.length > 0) throw new RpcError(INVALID_PARAMS, `${live.join(', ')} ${live.length === 1 ? 'is' : 'are'} live, set by what runs; a ${name} may not write ${live.length === 1 ? 'it' : 'them'}`);
        }
        const rules = secretRules();
        const problem = (line: string): void => { warn(kind!, line); };
        const vault = getVault?.();
        let invokeInput = input;
        let journal: MoveSecretsJournal | undefined;
        let plannedCreateKey: string | undefined;
        let removeOwner: ConnectorOwner | undefined;

        if (name === 'remove' && target !== undefined && found !== undefined) {
          removeOwner = secretOwnerOf(kind!, target);
          refuseOwner(list.name, 'remove', removeOwner, reader);
        } else if (name === 'create') {
          const fields = input === undefined ? [] : rowSecretPaths(kind!, kind!.schema, input, {}, true);
          const hasSecrets = input !== undefined && fields.some((path) => atPath(input, path) !== undefined);
          if (hasSecrets) {
            plannedCreateKey = resolveRowKeyForCreate(kind!, input!, 'store secrets on create');
            const secretOwner = secretOwnerOf(kind!, plannedCreateKey);
            refuseOwner(list.name, 'write', secretOwner, reader);
            if ((await find(plannedCreateKey, undefined)) !== undefined) {
              throw new RpcError(INVALID_PARAMS, `${list.name} ${plannedCreateKey} already exists`);
            }
            const { instance, id: rowId } = partsOf(plannedCreateKey);
            const rowCtx = { id: rowId, ...(instance === undefined ? {} : { instance }), record: input! };
            journal = { written: new Map(), toDelete: [] };
            try {
              invokeInput = await moveSecrets({
                rules,
                fields,
                config: input!,
                held: {},
                owner: secretOwner,
                id: plannedCreateKey,
                vault,
                problem,
                allowReference: (_field, refName) => (kind!.mayReference === undefined ? false : kind!.mayReference(rowCtx, refName)),
                journal,
              });
            } catch (error) {
              await rollbackSecretJournal(journal, vault, plannedCreateKey, problem);
              throw error;
            }
          } else if (reader !== undefined && hasOwnedInstance(kind!)) {
            const candidate = resolveRowKeyForCreate(kind!, input ?? {}, 'create rows on owned instances');
            const targetOwner = secretOwnerOf(kind!, candidate);
            refuseOwner(list.name, 'write', targetOwner, reader);
            plannedCreateKey = candidate;
          }
        } else if (target !== undefined && found !== undefined) {
          const secretOwner = secretOwnerOf(kind!, target);
          refuseOwner(list.name, 'write', secretOwner, reader);
          if (input !== undefined) {
            const schema = name === 'update' ? kind!.schema : operation.input;
            const fields = rowSecretPaths(kind!, schema, input, found.row.record, name === 'update');
            if (fields.length > 0) {
              const rowCtx = { id: found.row.id, ...(found.row.instance === undefined ? {} : { instance: found.row.instance }), record: found.row.record };
              journal = { written: new Map(), toDelete: [] };
              try {
                invokeInput = await moveSecrets({
                  rules,
                  fields,
                  config: input,
                  held: found.row.record,
                  owner: secretOwner,
                  id: target,
                  vault,
                  problem,
                  allowReference: (_field, refName) => (kind!.mayReference === undefined ? false : kind!.mayReference(rowCtx, refName)),
                  journal,
                });
              } catch (error) {
                await rollbackSecretJournal(journal, vault, target, problem);
                throw error;
              }
            }
          }
        }

        const journalKey = plannedCreateKey ?? target ?? '';
        const runKind = async (work?: Parameters<ServedListKind['invoke']>[3]): Promise<string | void> => {
          try {
            const made = await kind!.invoke(name, found?.row, invokeInput, work, caller);
            if (plannedCreateKey !== undefined && typeof made === 'string' && made !== '' && made !== plannedCreateKey) {
              const detail = journal !== undefined ? `kind bug: keeping secrets under ${plannedCreateKey}` : 'kind bug';
              warn(kind!, `kind ${kind!.name} created ${made}, which differs from rowKey ${plannedCreateKey} (${detail})`);
            }
            if (journal !== undefined) await commitSecretJournal(journal, vault, journalKey, problem);
            if (removeOwner !== undefined && found !== undefined && target !== undefined) {
              await forgetAll(found.row.record, removeOwner, target, rules, vault, problem);
            }
            return made;
          } catch (error) {
            if (journal !== undefined) await rollbackSecretJournal(journal, vault, journalKey, problem);
            throw error;
          }
        };

        // A long call answers with its process at once; its work runs in it.
        if (operation.long === true && processes !== undefined) {
          const process = processes.start(list, kind!.name, async (work) => { await runKind(work); }, undefined, caller, operation.grant as Grant, target);
          return { process };
        }
        const made = await runKind(undefined);
        // In an instance list a create answers its row as `<instance>/<id>`, as the row is named.
        const id = typeof made === 'string' && made !== '' ? made : target;
        if (id === undefined) return {};
        const after = await find(id, reader);
        return after === undefined ? {} : await served(after.kind, after.row, after.live);
      },
    },
  };
  servedChannel.channel = channel;

  const provider: ResourceProvider = {
    describe: () => ({ title: list.title, ...(list.description === undefined ? {} : { description: list.description }) }),
    authorize: async (uri: string, reader: Principal): Promise<boolean> => {
      const key = uri.slice(`${list.name}://`.length).replace(/^\/+/, '');
      if (key === '' || (list.instances !== true && key.includes('/'))) return false;
      return mayReadRow(key, reader);
    },
    read: async (uri: string, _wanted?: string, reader?: Principal): Promise<Read> => {
      const key = uri.slice(`${list.name}://`.length).replace(/^\/+/, '');
      if (key === '' || (list.instances !== true && key.includes('/'))) throw absentResource(list.name, uri);
      if (reader !== undefined && !mayReadRow(key, reader)) {
        throw new RpcError(-32009, refusalReason(reader.id, `${list.name}:get:${key}` as Grant), {});
      }
      const found = await find(key, reader);
      if (found === undefined) throw absentResource(list.name, uri);
      return asFile(JSON.stringify(await served(found.kind, found.row, found.live), null, 2));
    },
  };

  const update = (
    next: ServedList,
    nextOnStateChanged?: (event: RuntimeStateChangedEvent) => void,
    nextVault?: () => Vault | undefined,
  ): void => {
    list = next;
    servedChannel.by = next.by;
    if (nextOnStateChanged !== undefined) onStateChanged = nextOnStateChanged;
    if (nextVault !== undefined) getVault = nextVault;
    wire();
  };

  const close = async (): Promise<void> => {
    for (const kind of kinds()) {
      if (kind.class !== 'runtime' || kind.stopOnClose !== true) continue;
      for (const instance of instancesOf(kind, undefined)) {
        let listRows: ListRow[];
        try {
          listRows = (await kind.rows.list({ filters: {} }, instance?.id, undefined))
            .map((row) => (instance === undefined ? row : { ...row, instance: instance.id }));
        }
        catch (error) {
          warn(kind, `kind ${kind.name} could not list rows of ${list.name} to stop on close: ${reason(error)}`);
          continue;
        }
        const liveById = await readLiveBatch(kind, listRows, instance?.id, false);
        for (const row of listRows) {
          const live = liveById.get(row.id);
          if (live === undefined || !RUNTIME_ACTIVE.has(live.status)) continue;
          const enriched = withLiveFields(kind, row, live);
          await Promise.resolve(kind.invoke('stop', enriched, undefined, undefined, undefined)).catch((error: unknown) => {
            warn(kind, `kind ${kind.name} could not stop ${keyOf(row)}: ${reason(error)}`);
          });
        }
      }
    }
  };

  return { served: servedChannel, provider, update, close };
}

/** The lists served over one base, by name, kept from one fold to the next. */
const servings = new WeakMap<object, Map<string, ListServing>>();

/**
 * The list served for `list.name` over `base`: the one an earlier fold over
 * the same base built, handed the list again, or a new one. A list that moved
 * to another channel is a new one.
 */
export function servedList(
  base: object,
  list: ServedList,
  onProblem?: (message: string) => void,
  processes?: ProcessesServing,
  onStateChanged?: (event: RuntimeStateChangedEvent) => void,
  vault?: () => Vault | undefined,
): ListServing {
  let held = servings.get(base);
  if (held === undefined) {
    held = new Map();
    servings.set(base, held);
  }
  const before = held.get(list.name);
  if (before !== undefined && before.served.scheme === list.channel) {
    before.update(list, onStateChanged, vault);
    return before;
  }
  const made = listChannel(list, onProblem, processes, onStateChanged, vault);
  held.set(list.name, made);
  return made;
}
