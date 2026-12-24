import { loggerOf } from '../src/log.js';
import { expect, it } from 'vitest';
import { invokeOperation, pluginOperationChannels } from '../src/kinds/operations.js';
import { PROCESSES_SCHEME } from '../src/lists/processes.js';
import { foldHostOptions, pluginHost } from '../src/plugins/plugins.js';
import { sdkVersion } from '../src/version.js';
import type { ServedRow } from '../src/lists/channel.js';
import type { RuntimeStateChangedEvent } from '../src/types/events.js';
import type { ListKindHandle, ListProcess, ListRow, OperationCaller, RuntimeState, RuntimeStatus } from '../src/types/lists.js';
import type { LoaderContext, ServedChannel } from '../src/types/plugin.js';
import type { Grant, Principal } from '../src/types/users.js';

/*
 * Unified `class: 'runtime'` kinds: systemd, launchd, process-compose or
 * host-owned child processes. Live state is read from `states`/`state`;
 * host-owned `start` and `stop` flow through `invoke` with optional
 * `controlGrant`; `runtime_state_changed` notifies plugins on transitions;
 * optional `processId` links to `x-ahpd-processes://`; and running rows
 * outlive the host by default unless `stopOnClose: true`.
 */

const root = '/nonexistent-list-runtime';
const context = (): LoaderContext => ({
  path: root, paths: [root], version: sdkVersion(), hostName: 'test', configDir: root, log: loggerOf(() => {}), say: () => {},
});
const holding = (grants: Grant[], id = 'ana'): Principal => ({
  id, roles: ['ops'], memberships: ['team:core'], can: (grant: Grant) => grants.includes(grant),
});

interface FixtureOptions {
  controlGrant?: Grant;
  stopOnClose?: boolean;
  withBatch?: boolean;
  withProcesses?: boolean;
  withWatchCloser?: boolean;
  initial?: Record<string, RuntimeState>;
}

function served(opts: FixtureOptions = {}) {
  const started: { id: string; caller?: OperationCaller }[] = [];
  const stopped: { id: string; caller?: OperationCaller }[] = [];
  const stateCalls: string[] = [];
  const batchCalls: string[][] = [];
  const alerts: string[] = [];
  const stateEvents: RuntimeStateChangedEvent[] = [];
  let watchClosed = 0;
  let supervisorThrows = false;

  const rows: ListRow[] = [
    { id: 'web', record: { name: 'web', command: 'node web.js' } },
    { id: 'worker', record: { name: 'worker', command: 'node worker.js' } },
  ];
  const liveMap = new Map<string, RuntimeState>(Object.entries(opts.initial ?? {
    web: {
      status: 'running',
      ...(opts.withProcesses === true ? { processId: 'web' } : {}),
      fields: { pid: 4242, restarts: 1, startedAt: '2026-12-24T00:00:00Z', health: { ready: true }, command: 'SHOULD_NOT_OVERWRITE' },
    },
    worker: { status: 'stopped', fields: { restarts: 0 } },
  }));
  const keptProcesses = new Map<string, ListProcess>([
    ['web', { id: 'web', title: 'web', origin: { row: 'web', operation: 'start' }, lifecycle: 'running' }],
  ]);

  const { host, contribution } = pluginHost('systemd', context(), {
    alert: (one) => { alerts.push(one.text); },
  });
  host.registerList({
    name: 'service',
    channel: 'x-ahpd-services',
    title: 'Services',
    filters: [{ field: 'status', type: 'enum' }],
    sorts: ['name', 'status'],
    defaultSort: 'name',
  });
  if (opts.controlGrant === 'service:control') {
    host.registerGrants('service', { operations: ['control'] });
  }
  const handle: ListKindHandle = host.registerKind({
    channel: 'x-ahpd-services',
    name: 'systemd',
    title: 'systemd',
    class: 'runtime',
    schema: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string' },
        command: { type: 'string' },
        status: { type: 'string', readOnly: true, 'x-ahpd-live': true, enum: ['running', 'starting', 'backoff', 'stopped', 'failed', 'completed', 'unreachable'] },
        pid: { type: 'number', readOnly: true, 'x-ahpd-live': true },
        restarts: { type: 'number', readOnly: true, 'x-ahpd-live': true },
        startedAt: { type: 'string', readOnly: true, 'x-ahpd-live': true },
        health: { type: 'object', readOnly: true, 'x-ahpd-live': true },
      },
    },
    operations: [
      { id: 'reload', label: 'Reload', offered: (record) => record['status'] === 'running' },
    ],
    rows: { list: () => rows, read: (id) => rows.find((one) => one.id === id) },
    ...(opts.withProcesses === true ? {
      processes: { list: () => [...keptProcesses.values()], read: (id) => keptProcesses.get(id) },
    } : {}),
    state: (row) => {
      stateCalls.push(row.id);
      if (supervisorThrows) throw new Error('dbus disconnected');
      return liveMap.get(row.id);
    },
    ...(opts.withBatch === false ? {} : {
      states: (listRows) => {
        batchCalls.push(listRows.map((one) => one.id));
        if (supervisorThrows) throw new Error('dbus disconnected');
        return liveMap;
      },
    }),
    ...(opts.controlGrant === undefined ? {} : { controlGrant: opts.controlGrant }),
    ...(opts.stopOnClose === undefined ? {} : { stopOnClose: opts.stopOnClose }),
    invoke: (op, row, input, _work, caller) => {
      if (op === 'start' && row !== undefined) {
        started.push({ id: row.id, ...(caller === undefined ? {} : { caller }) });
        liveMap.set(row.id, {
          status: 'running',
          ...(opts.withProcesses === true ? { processId: row.id } : {}),
          fields: { pid: 9001, restarts: 1 },
        });
        keptProcesses.set(row.id, { id: row.id, origin: { row: row.id, operation: 'start' }, lifecycle: 'running' });
        return undefined;
      }
      if (op === 'stop' && row !== undefined) {
        stopped.push({ id: row.id, ...(caller === undefined ? {} : { caller }) });
        liveMap.set(row.id, {
          status: 'stopped',
          ...(opts.withProcesses === true ? { processId: row.id } : {}),
          fields: { restarts: 1 },
        });
        keptProcesses.set(row.id, { id: row.id, origin: { row: row.id, operation: 'start' }, lifecycle: 'stopped' });
        return undefined;
      }
      if (op === 'update' && row !== undefined) {
        if (liveMap.get(row.id)?.status === 'unreachable') throw new Error('supervisor is unreachable');
        Object.assign(row.record, input);
        return row.id;
      }
      return undefined;
    },
  });
  if (opts.withWatchCloser !== false) {
    host.registerClose(() => { watchClosed += 1; });
  }

  // A second plugin observing `runtime_state_changed`.
  const { host: watcher, contribution: watcherContribution } = pluginHost('watcher', context());
  watcher.on('runtime_state_changed', (event) => { stateEvents.push(event); });

  const folded = foldHostOptions(
    { path: root, agents: [], grants: { operation: { operations: ['invoke'] } } },
    [contribution, watcherContribution],
  );
  expect(folded.problems).toEqual([]);
  const channel = folded.options.channels!['x-ahpd-services'] as ServedChannel;
  const published: { uri: string; action: Record<string, unknown> }[] = [];
  const subs = new Map<string, { client: string; reader: Principal | undefined }[]>();
  channel.publish = (uri, action) => { published.push({ uri, action }); };
  channel.subscribers = (uri) => subs.get(uri) ?? [];
  const watch = async (uri: string, client = 'c1') => {
    const snap = await channel.channel.snapshot(uri, undefined, client) as { records: ServedRow[] };
    subs.set(uri, [...(subs.get(uri) ?? []), { client, reader: undefined }]);
    return snap.records;
  };
  const method = invokeOperation({ channels: () => pluginOperationChannels(folded.options.channels), check: () => {} });
  const invoke = (operationId: string, extra: Record<string, unknown> = {}, grants: Grant[] = ['service:put', 'service:control']) =>
    method.handle({ channel: 'x-ahpd-services://', operationId, ...extra }, holding(grants), 'c1');
  const readOne = async (id: string): Promise<ServedRow> => {
    const got = await folded.options.resourceProviders!['service']!.read(`service://${id}`);
    return JSON.parse(got.data) as ServedRow;
  };
  const settle = async (): Promise<void> => { for (let n = 0; n < 10; n += 1) await Promise.resolve(); };
  return {
    folded, channel, handle, rows, liveMap, started, stopped, stateCalls, batchCalls, alerts, published, stateEvents,
    watch, invoke, method, readOne, settle,
    watchClosed: () => watchClosed,
    setThrows: (on: boolean) => { supervisorThrows = on; },
  };
}

it('starts nothing at boot, batch-reads live state, and merges only x-ahpd-live fields without requiring processes', async () => {
  const fx = served();
  expect(fx.started).toEqual([]);
  expect(fx.folded.options.channels![PROCESSES_SCHEME]).toBeUndefined();

  const records = await fx.watch('x-ahpd-services://');
  expect(fx.batchCalls).toEqual([['web', 'worker']]);
  expect(fx.stateCalls).toEqual([]);

  const web = records.find((one) => one.id === 'web')!;
  const worker = records.find((one) => one.id === 'worker')!;
  expect(web.live).toEqual({ status: 'running' });
  expect(web.record).toEqual({
    name: 'web',
    command: 'node web.js', // non-live field was NOT overwritten by live.fields.command
    status: 'running',
    pid: 4242,
    restarts: 1,
    startedAt: '2026-12-24T00:00:00Z',
    health: { ready: true },
  });
  expect(fx.rows[0]!.record).toEqual({ name: 'web', command: 'node web.js' });
  expect(web.operations).toEqual(['systemd/update', 'systemd/remove', 'systemd/stop', 'systemd/reload']);
  expect(web).not.toHaveProperty('process');

  expect(worker.live).toEqual({ status: 'stopped' });
  expect(worker.record['status']).toBe('stopped');
  expect(worker.operations).toEqual(['systemd/update', 'systemd/remove', 'systemd/start']);

  const single = await fx.readOne('web');
  expect(single.live).toEqual({ status: 'running' });
  expect(single.record['pid']).toBe(4242);
  expect(single.operations).toContain('systemd/stop');
});

it('falls back to per-row state() when states() batch hook is omitted', async () => {
  const fx = served({ withBatch: false });
  const records = await fx.watch('x-ahpd-services://');
  expect(fx.batchCalls).toEqual([]);
  expect(fx.stateCalls.sort()).toEqual(['web', 'worker']);
  expect(records.find((one) => one.id === 'web')?.live).toEqual({ status: 'running' });
});

it('links ServedRow.process to x-ahpd-processes:// when processId and processes are provided', async () => {
  const fx = served({ withProcesses: true });
  expect(fx.folded.options.channels![PROCESSES_SCHEME]).toBeDefined();
  const records = await fx.watch('x-ahpd-services://');
  const web = records.find((one) => one.id === 'web')!;
  expect(web.process).toEqual({ uri: 'x-ahpd-processes://x-ahpd-services/systemd/web', lifecycle: 'running' });
  expect(records.find((one) => one.id === 'worker')?.process).toBeUndefined();
});

it('offers start/stop across all runtime statuses and hides both when unreachable', async () => {
  const cases: readonly [RuntimeStatus, boolean, boolean][] = [
    ['stopped', true, false],
    ['failed', true, false],
    ['completed', true, false],
    ['running', false, true],
    ['starting', false, true],
    ['backoff', false, true],
    ['unreachable', false, false],
  ];
  for (const [status, expectsStart, expectsStop] of cases) {
    const fx = served({ initial: { web: { status }, worker: { status: 'stopped' } } });
    const records = await fx.watch('x-ahpd-services://');
    const web = records.find((one) => one.id === 'web')!;
    expect(web.live?.status, status).toBe(status);
    expect(web.record['status'], status).toBe(status);
    expect(web.operations.includes('systemd/start'), `${status} start`).toBe(expectsStart);
    expect(web.operations.includes('systemd/stop'), `${status} stop`).toBe(expectsStop);
    expect(web.operations.includes('systemd/reload'), `${status} reload`).toBe(status === 'running');
  }
});

it('routes start and stop through invoke with OperationCaller, respects controlGrant, and emits runtime_state_changed', async () => {
  const fx = served({ controlGrant: 'service:control' });
  const ops = fx.channel.channel.operations!.operations();
  expect(ops.find((one) => one.id === 'systemd/start')?.grant).toBe('service:control');
  expect(ops.find((one) => one.id === 'systemd/stop')?.grant).toBe('service:control');

  // Establish initial baseline via subscribe (baseline read does not emit fake transitions).
  await fx.watch('x-ahpd-services://');
  expect(fx.stateEvents).toEqual([]);

  // Caller with only service:put is refused when controlGrant is service:control.
  await expect(fx.invoke('systemd/start', { target: { id: 'worker' } }, ['service:put'])).rejects.toThrow(/service:control/);
  expect(await fx.method.authorize!({ channel: 'x-ahpd-services://', operationId: 'systemd/start' }, holding(['service:put']))).toBe(false);
  expect(await fx.method.authorize!({ channel: 'x-ahpd-services://', operationId: 'systemd/start' }, holding(['service:control']))).toBe(true);

  // Starting worker calls invoke('start', row, ...) and returns refreshed ServedRow.
  const startedRow = await fx.invoke('systemd/start', { target: { id: 'worker' } }, ['service:control']) as ServedRow;
  await fx.settle();
  expect(startedRow.id).toBe('worker');
  expect(startedRow.live).toEqual({ status: 'running' });
  expect(startedRow.record['pid']).toBe(9001);
  expect(startedRow.operations).toContain('systemd/stop');
  expect(startedRow.operations).not.toContain('systemd/start');
  expect(fx.started).toHaveLength(1);
  expect(fx.started[0]!.caller?.owner).toBe('user:ana');
  expect(Object.isFrozen(fx.started[0]!.caller)).toBe(true);

  // Stopping web calls invoke('stop', row, ...).
  const stoppedRow = await fx.invoke('systemd/stop', { target: { id: 'web' } }, ['service:control']) as ServedRow;
  await fx.settle();
  expect(stoppedRow.live).toEqual({ status: 'stopped' });
  expect(stoppedRow.operations).toContain('systemd/start');
  expect(fx.stopped).toHaveLength(1);
  expect(fx.stopped[0]!.caller?.owner).toBe('user:ana');

  // When worker finishes on its own and calls handle.changed, runtime_state_changed fires with completed.
  fx.liveMap.set('worker', { status: 'completed' });
  fx.handle.changed(undefined, 'worker');
  await fx.settle();

  expect(fx.stateEvents).toEqual([
    { type: 'runtime_state_changed', list: 'service', channel: 'x-ahpd-services', kind: 'systemd', id: 'worker', previousStatus: 'stopped', status: 'running' },
    { type: 'runtime_state_changed', list: 'service', channel: 'x-ahpd-services', kind: 'systemd', id: 'web', previousStatus: 'running', status: 'stopped' },
    { type: 'runtime_state_changed', list: 'service', channel: 'x-ahpd-services', kind: 'systemd', id: 'worker', previousStatus: 'running', status: 'completed' },
  ]);
});

it('filters and notifies subscribers on live state changes via handle.changed', async () => {
  const fx = served();
  const runningOnly = await fx.watch('x-ahpd-services://?status=running');
  expect(runningOnly.map((one) => one.id)).toEqual(['web']);

  fx.liveMap.set('worker', { status: 'running', fields: { pid: 5555 } });
  fx.handle.changed(undefined, 'worker');
  await fx.settle();
  expect(fx.published.at(-1)).toMatchObject({
    uri: 'x-ahpd-services://?status=running',
    action: { type: 'x-ahpd-services/added', id: 'worker', live: { status: 'running' } },
  });

  fx.liveMap.set('web', { status: 'failed' });
  fx.handle.changed(undefined, 'web');
  await fx.settle();
  expect(fx.published.at(-1)).toMatchObject({
    uri: 'x-ahpd-services://?status=running',
    action: { type: 'x-ahpd-services/removed', id: 'web' },
  });
});

it('degrades thrown state reads to unreachable, hides start/stop, and refuses writes to live fields', async () => {
  const fx = served();
  fx.setThrows(true);

  const records = await fx.watch('x-ahpd-services://');
  expect(records.every((one) => one.live?.status === 'unreachable')).toBe(true);
  expect(records.every((one) => one.record['status'] === 'unreachable')).toBe(true);
  expect(records.every((one) => !one.operations.includes('systemd/start') && !one.operations.includes('systemd/stop'))).toBe(true);
  expect(fx.alerts.some((line) => line.includes('dbus disconnected'))).toBe(true);

  await expect(fx.invoke('systemd/start', { target: { id: 'worker' } })).rejects.toThrow(/not offered/);
  await expect(fx.invoke('systemd/stop', { target: { id: 'web' } })).rejects.toThrow(/not offered/);

  fx.setThrows(false);
  fx.liveMap.set('web', { status: 'unreachable' });
  await expect(fx.invoke('systemd/update', { target: { id: 'web' }, input: { name: 'web', command: 'node v2.js' } })).rejects.toThrow(/unreachable/);
  await expect(fx.invoke('systemd/create', { input: { name: 'api', status: 'running' } })).rejects.toThrow(/status is live/);
});

it('leaves running rows alone on close by default, and stops active rows when stopOnClose is true', async () => {
  // Default stopOnClose (false): registerClose runs to stop watches, never calls invoke('stop').
  const outlives = served();
  await outlives.watch('x-ahpd-services://');
  for (const one of outlives.folded.options.closers ?? []) await one.close();
  expect(outlives.watchClosed()).toBe(1);
  expect(outlives.stopped).toEqual([]);

  // With stopOnClose: true: active rows (web: running) are stopped with no caller; stopped rows (worker) are untouched.
  const stops = served({ stopOnClose: true });
  await stops.watch('x-ahpd-services://');
  for (const one of stops.folded.options.closers ?? []) await one.close();
  expect(stops.watchClosed()).toBe(1);
  expect(stops.stopped).toEqual([{ id: 'web' }]);
});

it('refuses invalid runtime kind declarations and runtime-only fields on data kinds', () => {
  const { host } = pluginHost('bad', context());
  const base = {
    channel: 'x-ahpd-services', name: 'bad', title: 'Bad', class: 'runtime' as const, schema: { type: 'object' },
    rows: { list: () => [], read: () => undefined }, invoke: () => undefined,
  };
  expect(() => host.registerKind(base)).toThrow(/registerKind.*state/);
  expect(() => host.registerKind({ ...base, state: () => undefined, states: 'nope' as never })).toThrow(/registerKind.*states/);
  expect(() => host.registerKind({ ...base, state: () => undefined, controlGrant: 'bad' as never })).toThrow(/registerKind.*controlGrant/);
  expect(() => host.registerKind({ ...base, state: () => undefined, stopOnClose: 'yes' as never })).toThrow(/registerKind.*stopOnClose/);
  expect(() => host.registerKind({ ...base, class: 'data', state: () => undefined })).toThrow(/only on a kind with class runtime/);
  expect(() => host.registerKind({ ...base, class: 'data', controlGrant: 'service:control' })).toThrow(/only on a kind with class runtime/);
  expect(() => host.registerKind({ ...base, class: 'data', stopOnClose: true })).toThrow(/only on a kind with class runtime/);
});
