/**
 * What ahpd runs, as one channel: `x-ahpd-processes://`.
 *
 * A process is one run of something a list's record describes: a service a
 * kind started, a deploy, a CI job. The kind keeps its processes, from where
 * the work lives, and answers them through `processes`; the host keeps none.
 * A process reads at `x-ahpd-processes://<channel>/<kind>/<id>`, where
 * `<channel>` is the scheme of the channel the kind is on, so the path names
 * the kind to ask, and the channel's root lists every process a reader
 * may see.
 *
 * While a process the host started runs, the host holds its abort signal and
 * relays each report to the process's subscribers as `x-ahpd-processes/reported`.
 * When a kind says a process changed, the host reads it again and sends it as
 * `x-ahpd-processes/changed` on its URI and on the root. `x-ahpd/processes/stop`
 * aborts a process the host runs, or asks the kind to stop one it does not.
 */

import { randomUUID } from 'node:crypto';
import { canForRow, canSomeFor, parseGrant, supportsRowPatterns } from '../access/users.js';
import { refusalReason } from '../host/gate.js';
import { INVALID_PARAMS, RpcError } from '../rpc.js';
import { reason } from '../utils/values.js';
import type { ListProcess, ListProcesses, OperationCaller, ProcessLifecycle, ProcessReport, ProcessWork, ServedList } from '../types/lists.js';
import type { PluginChannel, PluginMethod, ServedChannel, ServedMethod } from '../types/plugin.js';
import type { Owner } from '../types/usage.js';
import type { Grant, Principal } from '../types/users.js';

export const PROCESSES_SCHEME = 'x-ahpd-processes';
export const PROCESSES = `${PROCESSES_SCHEME}://`;
export const PROCESS_STOP = 'x-ahpd/processes/stop';
/** The grant the channel and the stop name; a reader of the process's list is let in by `authorize`. */
export const PROCESS_GRANT = 'process:get' as Grant;

/** The protocol's code for a resource that is not there. */
const NOT_FOUND = -32008;

/** One process as a client reads it: the kind's process, with its URI, the channel of its list, and its kind. */
export interface ServedProcess extends ListProcess {
  uri: string;
  channel: string;
  kind: string;
}

/** The channel of processes over one base, its stop command, and how a list starts a process. */
export interface ProcessesServing {
  served: ServedChannel;
  method: ServedMethod;
  /** Serve the lists a fold joined. */
  update(lists: Record<string, ServedList>): void;
  /** Run `work` as a new process of a kind, and answer its URI at once. */
  /** `source` is the kind, or the plugin that added the operation, whose processes it is. */
  start(list: ServedList, source: string, work: (process: ProcessWork) => Promise<void>, onReport?: () => void, caller?: OperationCaller, grant?: Grant, rowKey?: string): string;
  /** How a process the host runs is going, by its last report, or nothing for one it does not run. */
  lifecycleOf(uri: string): ProcessLifecycle | undefined;
  /** Abort one process the host runs. */
  abort(uri: string): void;
  /** Abort every process the host runs, as it closes. */
  abortAll(): void;
  /** Read a process again and tell its subscribers. */
  changed(channel: string, kind: string, id: string): void;
}

/** The URI of one process. */
export const processUri = (channel: string, kind: string, id: string): string => `${PROCESSES}${channel}/${kind}/${encodeURIComponent(id)}`;

/** The channel, kind and id a process URI names, or nothing for the root. */
const partsOf = (uri: string): { channel: string; kind: string; id: string } | undefined => {
  const path = uri.slice(PROCESSES.length).replace(/^\/+/, '');
  if (path === '') return undefined;
  const [channel, kind, ...rest] = path.split('/');
  if (channel === undefined || kind === undefined || rest.length === 0) {
    throw new RpcError(INVALID_PARAMS, `${uri} is not a process; read ${PROCESSES}<channel>/<kind>/<id>`);
  }
  return { channel, kind, id: decodeURIComponent(rest.join('/')) };
};

/** Build the channel of processes. `onProblem` is told of a kind that fails to answer. */
export function processesChannel(onProblem: (message: string) => void = () => {}): ProcessesServing {
  let lists: Record<string, ServedList> = {};
  /** The abort of each process the host runs now, by URI. */
  const running = new Map<string, AbortController>();
  /** The last lifecycle each process the host started reported, by URI. */
  const lifecycles = new Map<string, ProcessLifecycle>();
  /** Who asked the host to start each process, by URI, while this host holds it. */
  const starters = new Map<string, Owner>();
  /** The relaying plugin that started each process, by URI, while this host holds it. */
  const actors = new Map<string, `plugin:${string}`>();
  /** The delegated subject and delegation id for each process, by URI. */
  const subjects = new Map<string, string>();
  const delegationIds = new Map<string, string>();
  /** The grant of the operation that started each host-run process, by URI. */
  const grants = new Map<string, Grant>();
  /** The canonical row key each host-run process targeted, by URI. */
  const rowsByUri = new Map<string, string>();
  /** Deduplicates warnings for malformed `origin.row` values per `(kind, processId, row)`. */
  const warnedOrigin = new Set<string>();

  /** What keeps the processes a path names: a kind of the list, or a plugin that added an operation onto it. */
  interface Source { name: string; by: string; processes: ListProcesses; operations: readonly { id: string; grant?: string }[]; problem?: (line: string) => void }
  const sourcesOf = (list: ServedList): Source[] => [
    ...Object.values(list.kinds).flatMap((kind): Source[] => (kind.processes === undefined ? [] : [{
      name: kind.name, by: kind.by, processes: kind.processes, operations: kind.operations ?? [], ...(kind.problem === undefined ? {} : { problem: kind.problem }),
    }])),
    ...(list.operations ?? []).flatMap((added): Source[] => (added.processes === undefined ? [] : [{
      name: added.owner, by: added.by, processes: added.processes, operations: [added.operation], ...(added.problem === undefined ? {} : { problem: added.problem }),
    }])),
  ];
  /** The list served on a channel scheme. */
  const listOn = (channel: string): ServedList | undefined => Object.values(lists).find((one) => one.channel === channel);
  const kindOf = (channel: string, name: string): { list: ServedList; kind: Source } => {
    const held = listOn(channel);
    const found = held === undefined ? undefined : sourcesOf(held).find((one) => one.name === name);
    if (held === undefined || found === undefined) throw new RpcError(NOT_FOUND, `No processes of ${channel} ${name}`);
    return { list: held, kind: found };
  };

  /** Whether a reader has any read access (unscoped or row-narrowed) on the list for `channel`. */
  const mayReadAny = (channel: string, reader: Principal | undefined): boolean => {
    if (reader === undefined) return true;
    const list = listOn(channel);
    return list !== undefined && canSomeFor(reader, `${list.name}:get` as Grant);
  };

  /** Whether a reader may read one process of `channel`, scoped to `rowKey` when present. */
  const mayReadProcess = (channel: string, rowKey: string | undefined, reader: Principal | undefined): boolean => {
    if (reader === undefined) return true;
    const list = listOn(channel);
    if (list === undefined) return false;
    const grant = `${list.name}:get` as Grant;
    return rowKey === undefined ? reader.can(grant) : canForRow(reader, grant, rowKey);
  };

  /** Why `origin.row` is not a canonical row key for `list`, or `undefined` when valid. */
  const originRowProblem = (list: ServedList, row: string): string | undefined => {
    if (row.includes(':') || /[\s\u0000-\u001f\u007f]/u.test(row)) {
      return 'contains invalid characters';
    }
    const segments = row.split('/');
    for (const seg of segments) {
      if (seg === '' || seg === '.' || seg === '..') {
        return 'contains empty, ., or .. segments';
      }
    }
    if (list.instances === true) {
      if (segments.length !== 2) {
        return `must be <instance>/<id> on instance list ${list.name}`;
      }
    }
    else if (segments.length !== 1) {
      return `must be <id> with no / on list ${list.name}`;
    }
    return undefined;
  };

  /**
   * Canonical row key associated with a process, preferring the host-recorded
   * target over `origin.row`.
   *
   * A malformed `origin.row` (such as a bare id missing `<instance>/` on an
   * instance list, or a `/` on a plain list) fails closed to `undefined` so
   * only readers holding unscoped `<list>:get` see the process, and reports one
   * warning on the plugin.
   */
  const rowKeyOf = (list: ServedList, kind: Source, uri: string, process?: ListProcess): string | undefined => {
    const recorded = rowsByUri.get(uri);
    if (recorded !== undefined) return recorded;
    const raw = process?.origin?.row;
    if (raw === undefined || raw === '') return undefined;
    const problem = originRowProblem(list, raw);
    if (problem !== undefined) {
      const tag = `${list.channel}\0${kind.name}\0${process?.id ?? uri}\0${raw}`;
      if (!warnedOrigin.has(tag)) {
        warnedOrigin.add(tag);
        const message = `kind ${kind.name} process ${process?.id ?? uri} has invalid origin.row "${raw}" (${problem}); falling back to unnarrowed ${list.name}:get`;
        kind.problem?.(message);
        onProblem(`plugin ${kind.by}: ${message}`);
      }
      return undefined;
    }
    return raw;
  };

  const served = (channel: string, kind: string, process: ListProcess): ServedProcess => {
    const uri = processUri(channel, kind, process.id);
    const startedBy = process.startedBy ?? starters.get(uri);
    const actor = process.actor ?? actors.get(uri);
    const subject = process.subject ?? subjects.get(uri);
    const delegationId = process.delegationId ?? delegationIds.get(uri);
    return {
      ...process,
      ...(startedBy === undefined ? {} : { startedBy }),
      ...(actor === undefined ? {} : { actor }),
      ...(subject === undefined ? {} : { subject }),
      ...(delegationId === undefined ? {} : { delegationId }),
      uri,
      channel,
      kind,
    };
  };

  const read = async (uri: string, reader: Principal | undefined, checkAccess = true): Promise<ServedProcess> => {
    const parts = partsOf(uri);
    if (parts === undefined) throw new RpcError(INVALID_PARAMS, `${uri} is the list of processes`);
    const { list, kind } = kindOf(parts.channel, parts.kind);
    const process = await kind.processes.read(parts.id, reader);
    if (process === undefined) throw new RpcError(NOT_FOUND, `No process at ${uri}`);
    const rowKey = rowKeyOf(list, kind, uri, process);
    if (checkAccess && reader !== undefined && !mayReadProcess(parts.channel, rowKey, reader)) {
      const needed = (rowKey === undefined ? `${list.name}:get` : `${list.name}:get:${rowKey}`) as Grant;
      throw new RpcError(-32009, refusalReason(reader.id, needed), {});
    }
    return served(parts.channel, parts.kind, process);
  };

  /** Every process a reader may see, from each kind that keeps them, newest first. */
  const all = async (reader: Principal | undefined): Promise<ServedProcess[]> => {
    const asked: Promise<ServedProcess[]>[] = [];
    for (const list of Object.values(lists)) {
      if (!mayReadAny(list.channel, reader)) continue;
      for (const kind of sourcesOf(list)) {
        asked.push(Promise.resolve(kind.processes.list(reader))
          .then((processes) => processes
            .filter((one) => mayReadProcess(list.channel, rowKeyOf(list, kind, processUri(list.channel, kind.name, one.id), one), reader))
            .map((one) => served(list.channel, kind.name, one)))
          .catch((error: unknown) => {
            kind.problem?.(`kind ${kind.name} could not list its processes: ${reason(error)}`);
            onProblem(`plugin ${kind.by}: kind ${kind.name} could not list its processes: ${reason(error)}`);
            return [];
          }));
      }
    }
    return (await Promise.all(asked)).flat().sort((left, right) => String(right.startedAt ?? '').localeCompare(String(left.startedAt ?? '')));
  };

  const servedChannel: ServedChannel = {
    by: 'ahpd',
    scheme: PROCESSES_SCHEME,
    channel: undefined as unknown as PluginChannel,
  };

  const send = (uri: string, action: { type: string } & Record<string, unknown>, channel?: string, rowKey?: string): void => {
    servedChannel.publish?.(uri, action, channel === undefined ? {} : { visible: (reader) => mayReadProcess(channel, rowKey, reader) });
  };

  const channel: PluginChannel = {
    grant: PROCESS_GRANT,
    describe: () => ({ title: 'Processes', description: 'What this host runs: services, deploys and jobs.' }),
    // A reader of a process's list (or matching row grant) may read it; the root lists only what each reader may read.
    authorize: async (uri, reader) => {
      const parts = partsOf(uri);
      if (parts === undefined) return true;
      const list = listOn(parts.channel);
      if (list === undefined) return false;
      if (reader.can(`${list.name}:get` as Grant)) return true;
      const recordedRow = rowsByUri.get(uri);
      if (recordedRow !== undefined) return mayReadProcess(parts.channel, recordedRow, reader);
      try {
        const { kind } = kindOf(parts.channel, parts.kind);
        const process = await kind.processes.read(parts.id, undefined);
        if (process === undefined) return false;
        return mayReadProcess(parts.channel, rowKeyOf(list, kind, uri, process), reader);
      }
      catch {
        return false;
      }
    },
    snapshot: async (uri, reader) => {
      const parts = partsOf(uri);
      if (parts === undefined) return { processes: await all(reader) };
      return { process: await read(uri, reader) };
    },
  };
  servedChannel.channel = channel;

  /** The base grant and optional canonical row key required to stop a process. */
  const stopRequirement = async (uri: string, reader: Principal | undefined): Promise<{ baseGrant: Grant; rowKey?: string; displayGrant: Grant }> => {
    const process = await read(uri, reader, false);
    const { list, kind } = kindOf(process.channel, process.kind);
    const rowKey = rowKeyOf(list, kind, uri, process);
    const recorded = grants.get(uri);
    const baseGrant: Grant = recorded ?? (() => {
      const operation = kind.operations.find((one) => one.id === process.origin?.operation);
      return (operation?.grant ?? `${list.name}:put`) as Grant;
    })();
    const parsed = parseGrant(baseGrant);
    const displayGrant: Grant = rowKey !== undefined && parsed !== undefined && parsed.pattern === undefined && supportsRowPatterns(parsed.subject)
      ? `${baseGrant}:${rowKey}` as Grant
      : baseGrant;
    return { baseGrant, ...(rowKey === undefined ? {} : { rowKey }), displayGrant };
  };

  const stop: PluginMethod = {
    grant: PROCESS_GRANT,
    authorize: async (params, reader) => {
      const uri = typeof params['process'] === 'string' ? params['process'] : '';
      try {
        const { baseGrant, rowKey } = await stopRequirement(uri, reader);
        return canForRow(reader, baseGrant, rowKey);
      }
      catch { return false; }
    },
    describe: () => ({ title: 'Stop a process', description: 'Stops one process this host runs, or asks its kind to stop it.' }),
    handle: async (params, reader) => {
      const uri = typeof params['process'] === 'string' ? params['process'] : '';
      const { baseGrant, rowKey, displayGrant } = await stopRequirement(uri, reader);
      if (reader !== undefined && !canForRow(reader, baseGrant, rowKey)) throw new RpcError(-32009, `Stopping ${uri} needs ${displayGrant}`);
      const held = running.get(uri);
      if (held !== undefined) {
        held.abort();
        return {};
      }
      const parts = partsOf(uri)!;
      const { kind } = kindOf(parts.channel, parts.kind);
      if (kind.processes.stop === undefined) throw new RpcError(INVALID_PARAMS, `${uri} is not running on this host, and its kind cannot stop it`);
      await kind.processes.stop(parts.id);
      return {};
    },
  };

  const start: ProcessesServing['start'] = (list, source, work, onReport, caller, grant, rowKey) => {
    const id = randomUUID();
    const uri = processUri(list.channel, source, id);
    const abort = new AbortController();
    running.set(uri, abort);
    if (grant !== undefined) grants.set(uri, grant);
    if (rowKey !== undefined && rowKey !== '') rowsByUri.set(uri, rowKey);
    if (caller?.owner !== undefined) starters.set(uri, caller.owner);
    if (caller?.actor !== undefined) actors.set(uri, caller.actor);
    if (caller?.subject !== undefined) subjects.set(uri, caller.subject);
    if (caller?.delegationId !== undefined) delegationIds.set(uri, caller.delegationId);
    const report = (said: ProcessReport): void => {
      if (said.lifecycle !== undefined) lifecycles.set(uri, said.lifecycle);
      send(uri, { type: `${PROCESSES_SCHEME}/reported`, ...said }, list.channel, rowKey);
      onReport?.();
    };
    report({ lifecycle: 'running' });
    void work({ id, report, signal: abort.signal, ...(caller === undefined ? {} : { caller }) })
      .then(() => { report({ lifecycle: abort.signal.aborted ? 'stopped' : 'completed' }); })
      .catch((error: unknown) => {
        report(abort.signal.aborted ? { lifecycle: 'stopped' } : { lifecycle: 'failed', error: reason(error) });
        if (!abort.signal.aborted) onProblem(`${uri} failed: ${reason(error)}`);
      })
      .finally(() => { running.delete(uri); });
    return uri;
  };

  const changed: ProcessesServing['changed'] = (channel, kind, id) => {
    const uri = processUri(channel, kind, id);
    void read(uri, undefined, false)
      .then((process) => {
        const { list, kind: source } = kindOf(channel, kind);
        const rowKey = rowKeyOf(list, source, uri, process);
        const action = { type: `${PROCESSES_SCHEME}/changed`, process };
        send(uri, action, channel, rowKey);
        send(PROCESSES, action, channel, rowKey);
      })
      .catch((error: unknown) => { onProblem(`${uri} could not be read: ${reason(error)}`); });
  };

  return {
    served: servedChannel,
    method: { by: 'ahpd', name: PROCESS_STOP, method: stop },
    update: (next) => { lists = next; },
    start,
    changed,
    lifecycleOf: (uri) => lifecycles.get(uri),
    abort: (uri) => { running.get(uri)?.abort(); },
    abortAll: () => { for (const one of running.values()) one.abort(); },
  };
}

/** The channel of processes kept for one base from one fold to the next. */
const servings = new WeakMap<object, ProcessesServing>();

/** The channel of processes over `base`: the one an earlier fold built, or a new one. */
export function servedProcesses(base: object): ProcessesServing {
  let held = servings.get(base);
  if (held === undefined) {
    held = processesChannel();
    servings.set(base, held);
  }
  return held;
}
