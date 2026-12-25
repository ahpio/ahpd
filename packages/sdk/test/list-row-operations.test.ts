import { loggerOf } from '../src/log.js';
import { expect, it } from 'vitest';
import { invokeOperation, pluginOperationChannels } from '../src/kinds/operations.js';
import { createRelayAuthority } from '../src/access/relay.js';
import { foldHostOptions, pluginHost } from '../src/plugins/plugins.js';
import { ACTS_FOR_META, ACTS_FOR_PROOF_META } from '../src/sessions/actsfor.js';
import { sdkVersion } from '../src/version.js';
import type { ServedRow } from '../src/lists/channel.js';
import type { KindOperation } from '../src/types/kinds.js';
import type { ListKindHandle, ListProcess, ListRow, OperationCaller, RuntimeState } from '../src/types/lists.js';
import type { LoaderContext, ServedChannel } from '../src/types/plugin.js';
import type { Grant, Principal } from '../src/types/users.js';

/*
 * Per-row operations declared via `registerKind({ rowOperations })`:
 * - Each row can expose its own operations with distinct input schemas,
 *   confirmations, `long` flags, and explicit subject-scoped grants.
 * - `ServedRow.operations` lists all offered IDs (shared + row-own), while
 *   `ServedRow.rowOperations` carries full definitions for row-own operations.
 * - `x-ahpd/invokeOperation` resolves the target row's operation in both
 *   `authorize` and `handle`, checks the grant and input schema, supports
 *   `long: true` processes, enforces instance ownership and relays, and drops
 *   invalid entries with a plugin warning without breaking the list.
 */

const root = '/nonexistent-list-row-operations';
const context = (): LoaderContext => ({
  path: root, paths: [root], version: sdkVersion(), hostName: 'test', configDir: root, log: loggerOf(() => {}), say: () => {},
});
const holding = (grants: Grant[], id = 'ana'): Principal => ({
  id, roles: ['ops'], memberships: ['team:core'], can: (grant: Grant) => grants.includes(grant),
});

/** Minimal required-field JSON Schema checker matching the daemon's validator. */
const checkInput = (value: unknown, schema: Record<string, unknown>, label: string): void => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${label} must be an object`);
  }
  const bag = value as Record<string, unknown>;
  const required = Array.isArray(schema['required']) ? schema['required'] as string[] : [];
  for (const field of required) {
    if (bag[field] === undefined) throw new Error(`${label}.${field} is required`);
  }
  const properties = (typeof schema['properties'] === 'object' && schema['properties'] !== null
    ? schema['properties'] : {}) as Record<string, Record<string, unknown>>;
  for (const [field, val] of Object.entries(bag)) {
    const spec = properties[field];
    if (spec === undefined) continue;
    if (spec['type'] === 'string' && typeof val !== 'string') throw new Error(`${label}.${field} must be a string`);
    if (spec['type'] === 'boolean' && typeof val !== 'boolean') throw new Error(`${label}.${field} must be a boolean`);
    if (Array.isArray(spec['enum']) && !spec['enum'].includes(val)) {
      throw new Error(`${label}.${field} must be one of ${(spec['enum'] as string[]).join(', ')}`);
    }
  }
};

interface FixtureOptions {
  withProcesses?: boolean;
  instances?: boolean;
  rowOperations?: (row: ListRow) => KindOperation[] | Promise<KindOperation[]>;
}

function served(opts: FixtureOptions = {}) {
  const calls: { op: string; rowId?: string; instance?: string; input?: Record<string, unknown>; processId?: string; caller?: OperationCaller }[] = [];
  const alerts: string[] = [];
  const keptProcesses = new Map<string, ListProcess>();
  const liveMap = new Map<string, RuntimeState>([
    ['web', { status: 'running' }],
    ['postgres', { status: 'running' }],
    ['postgres-b', { status: 'running' }],
    ['redis', { status: 'stopped' }],
  ]);
  const rows: ListRow[] = [
    { id: 'web', record: { name: 'web', role: 'frontend' } },
    { id: 'postgres', record: { name: 'postgres', role: 'db' } },
    { id: 'postgres-b', record: { name: 'postgres-b', role: 'db-replica' } },
    { id: 'redis', record: { name: 'redis', role: 'cache' } },
  ];

  const defaultRowOperations = (row: ListRow): KindOperation[] => {
    if (row.id === 'postgres') {
      return [
        {
          id: 'migrate',
          label: 'Run Migrations',
          description: 'Apply pending SQL migrations.',
          icon: 'database',
          confirmation: 'Run migrations on postgres?',
          grant: 'service:migrate',
          input: {
            type: 'object',
            required: ['target'],
            properties: {
              target: { type: 'string' },
              dryRun: { type: 'boolean' },
            },
          },
          offered: (record) => record['status'] === 'running',
        },
        {
          id: 'backup',
          label: 'Backup Primary',
          grant: 'service:backup',
          long: opts.withProcesses === true,
          input: {
            type: 'object',
            required: ['format'],
            properties: { format: { type: 'string', enum: ['sql', 'custom'] } },
          },
        },
      ];
    }
    if (row.id === 'postgres-b') {
      return [
        {
          id: 'backup',
          label: 'Backup Replica',
          grant: 'service:backupReplica',
          input: {
            type: 'object',
            required: ['bucket'],
            properties: { bucket: { type: 'string' } },
          },
        },
      ];
    }
    if (row.id === 'web') {
      return [
        {
          id: 'create-admin',
          label: 'Create Admin',
          grant: 'service:admin',
          input: {
            type: 'object',
            required: ['email'],
            properties: { email: { type: 'string' } },
          },
        },
      ];
    }
    return [];
  };

  const { host, contribution } = pluginHost('services', context(), {
    alert: (one) => { alerts.push(one.text); },
  });
  host.registerList({
    name: 'service',
    channel: 'x-ahpd-services',
    title: 'Services',
    ...(opts.instances === true ? { instances: true } : {}),
  });
  host.registerGrants('service', { operations: ['migrate', 'backup', 'backupReplica', 'admin'] });
  const handle: ListKindHandle = host.registerKind({
    channel: 'x-ahpd-services',
    name: 'unit',
    title: 'Unit',
    class: 'runtime',
    schema: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string' },
        role: { type: 'string' },
        status: { type: 'string', readOnly: true, 'x-ahpd-live': true },
      },
    },
    operations: [
      { id: 'reload', label: 'Reload', grant: 'service:put' },
    ],
    rows: {
      list: () => rows,
      read: (id) => rows.find((one) => one.id === id),
    },
    state: (row) => liveMap.get(row.id) ?? { status: 'stopped' },
    ...(opts.withProcesses === true ? {
      processes: {
        list: () => [...keptProcesses.values()],
        read: (id) => keptProcesses.get(id),
      },
    } : {}),
    rowOperations: opts.rowOperations ?? defaultRowOperations,
    invoke: (op, row, input, work, caller) => {
      calls.push({
        op,
        ...(row === undefined ? {} : { rowId: row.id }),
        ...(row?.instance === undefined ? {} : { instance: row.instance }),
        ...(input === undefined ? {} : { input }),
        ...(work === undefined ? {} : { processId: work.id }),
        ...(caller === undefined ? {} : { caller }),
      });
      if (work !== undefined) {
        keptProcesses.set(work.id, { id: work.id, title: op, lifecycle: 'completed' });
        work.report({ lifecycle: 'completed', line: `ran ${op}` });
      }
      return undefined;
    },
  });

  // Also add an operation via registerOperation to verify collision rejection.
  const { host: otherHost, contribution: otherContribution } = pluginHost('extra', context(), {
    alert: (one) => { alerts.push(one.text); },
  });
  otherHost.registerOperation({
    channel: 'x-ahpd-services',
    kinds: ['unit'],
    operation: { id: 'ping', label: 'Ping', grant: 'service:put' },
    invoke: () => undefined,
  });

  const folded = foldHostOptions({ path: root, agents: [] }, [contribution, otherContribution]);
  const channel = folded.options.channels?.['x-ahpd-services'] as ServedChannel;
  const provider = folded.options.resourceProviders?.['service']!;
  const published: { uri: string; action: Record<string, unknown> }[] = [];
  const watched = new Map<string, { client: string; reader: Principal | undefined }[]>();
  channel.publish = (uri, action) => { published.push({ uri, action }); };
  channel.subscribers = (uri) => watched.get(uri) ?? [];

  const relayAuthority = createRelayAuthority();
  const principals = new Map<string, Principal>([
    ['user:ana', holding(['service:migrate', 'service:backup', 'service:admin'], 'ana')],
    ['user:bob', holding(['service:put'], 'bob')],
  ]);

  const method = invokeOperation({
    channels: () => pluginOperationChannels(folded.options.channels),
    check: checkInput,
    relay: {
      resolve: (ask) => relayAuthority.resolve(ask),
      actingFor: async (owner) => {
        const principal = principals.get(owner);
        return principal === undefined ? undefined : { principal };
      },
    },
  });
  const stopProcess = folded.options.methods?.['x-ahpd/processes/stop']?.method;

  const snapshot = async (reader?: Principal, client = 'c1'): Promise<ServedRow[]> => {
    const uri = 'x-ahpd-services://';
    watched.set(uri, [{ client, reader }]);
    const snap = await channel.channel.snapshot(uri, reader, client) as { records: ServedRow[] };
    return snap.records;
  };
  const readOne = async (key: string, reader?: Principal): Promise<ServedRow> => {
    const got = await provider.read(`service://${key}`, undefined, reader);
    return JSON.parse(got.data) as ServedRow;
  };

  return { handle, channel, method, stopProcess, calls, alerts, liveMap, published, relayAuthority, snapshot, readOne };
}

it('lists each row with its own operations beside shared ones, and omits rowOperations when a row has none', async () => {
  const fx = served();
  const records = await fx.snapshot();
  const byId = Object.fromEntries(records.map((one) => [one.id, one]));

  expect(byId['postgres']?.operations).toEqual([
    'unit/update', 'unit/remove', 'unit/stop', 'unit/reload', 'unit/ping', 'unit/migrate', 'unit/backup',
  ]);
  expect(byId['postgres']?.rowOperations).toEqual([
    {
      id: 'unit/migrate',
      label: 'Run Migrations',
      description: 'Apply pending SQL migrations.',
      icon: 'database',
      confirmation: 'Run migrations on postgres?',
      grant: 'service:migrate',
      scopes: ['service'],
      input: {
        type: 'object',
        required: ['target'],
        properties: { target: { type: 'string' }, dryRun: { type: 'boolean' } },
      },
    },
    {
      id: 'unit/backup',
      label: 'Backup Primary',
      grant: 'service:backup',
      scopes: ['service'],
      input: {
        type: 'object',
        required: ['format'],
        properties: { format: { type: 'string', enum: ['sql', 'custom'] } },
      },
    },
  ]);

  expect(byId['web']?.operations).toContain('unit/create-admin');
  expect(byId['web']?.rowOperations).toHaveLength(1);

  // `redis` declares no row operations, so `rowOperations` is omitted.
  expect(byId['redis']?.operations).toEqual(['unit/update', 'unit/remove', 'unit/start', 'unit/reload', 'unit/ping']);
  expect(byId['redis']).not.toHaveProperty('rowOperations');

  // Single-row URI reads return the exact same `rowOperations`.
  const single = await fx.readOne('postgres');
  expect(single.operations).toContain('unit/migrate');
  expect(single.rowOperations?.map((one) => one.id)).toEqual(['unit/migrate', 'unit/backup']);
});

it('authorizes, validates distinct per-row input schemas and grants, and invokes the target row operation', async () => {
  const fx = served();
  const ana = holding(['service:migrate', 'service:backup'], 'ana');
  const bob = holding(['service:put'], 'bob');
  const replicaOps = holding(['service:backupReplica'], 'carol');

  // `authorize` admits ana for `unit/migrate` on `postgres`, refuses bob (who only has `service:put`),
  // and refuses `unit/migrate` on `web` (which does not offer it).
  expect(await fx.method.authorize?.({ channel: 'x-ahpd-services://', operationId: 'unit/migrate', target: { id: 'postgres' } }, ana)).toBe(true);
  expect(await fx.method.authorize?.({ channel: 'x-ahpd-services://', operationId: 'unit/migrate', target: { id: 'postgres' } }, bob)).toBe(false);
  expect(await fx.method.authorize?.({ channel: 'x-ahpd-services://', operationId: 'unit/migrate', target: { id: 'web' } }, ana)).toBe(false);

  // Direct handle call by bob is refused with -32009.
  await expect(fx.method.handle(
    { channel: 'x-ahpd-services://', operationId: 'unit/migrate', target: { id: 'postgres' }, input: { target: '20261224' } },
    bob,
    'c1',
  )).rejects.toMatchObject({ code: -32009 });

  // Invalid input for `postgres` is refused before `invoke` runs.
  await expect(fx.method.handle(
    { channel: 'x-ahpd-services://', operationId: 'unit/migrate', target: { id: 'postgres' }, input: {} },
    ana,
    'c1',
  )).rejects.toThrow('unit/migrate\'s input.target is required');
  expect(fx.calls).toEqual([]);

  // Valid invocation runs `kind.invoke('migrate', row, input, undefined, caller)` and returns the served row.
  const answered = await fx.method.handle(
    { channel: 'x-ahpd-services://', operationId: 'unit/migrate', target: { id: 'postgres' }, input: { target: '20261224', dryRun: true } },
    ana,
    'c1',
  ) as ServedRow;
  expect(answered.id).toBe('postgres');
  expect(fx.calls).toHaveLength(1);
  expect(fx.calls[0]).toMatchObject({
    op: 'migrate',
    rowId: 'postgres',
    input: { target: '20261224', dryRun: true },
    caller: { id: 'ana', owner: 'user:ana' },
  });

  // Two rows sharing the same operation id (`unit/backup`) enforce their own distinct schemas and grants.
  await expect(fx.method.handle(
    { channel: 'x-ahpd-services://', operationId: 'unit/backup', target: { id: 'postgres' }, input: { bucket: 's3://wrong-schema' } },
    ana,
    'c1',
  )).rejects.toThrow('format is required');
  await expect(fx.method.handle(
    { channel: 'x-ahpd-services://', operationId: 'unit/backup', target: { id: 'postgres-b' }, input: { bucket: 's3://backups' } },
    ana,
    'c1',
  )).rejects.toMatchObject({ code: -32009 });
  await fx.method.handle(
    { channel: 'x-ahpd-services://', operationId: 'unit/backup', target: { id: 'postgres-b' }, input: { bucket: 's3://backups' } },
    replicaOps,
    'c1',
  );
  expect(fx.calls.at(-1)).toMatchObject({ op: 'backup', rowId: 'postgres-b', input: { bucket: 's3://backups' } });
});

it('starts a process for a long: true row operation and enforces its grant on stop', async () => {
  const fx = served({ withProcesses: true });
  const ana = holding(['service:backup'], 'ana');
  const bob = holding(['service:put'], 'bob');
  const answered = await fx.method.handle(
    { channel: 'x-ahpd-services://', operationId: 'unit/backup', target: { id: 'postgres' }, input: { format: 'custom' } },
    ana,
    'c1',
  ) as { process?: string };
  expect(answered.process).toMatch(/^x-ahpd-processes:\/\/x-ahpd-services\/unit\//);
  const processId = answered.process!.slice('x-ahpd-processes://x-ahpd-services/unit/'.length);
  expect(fx.calls.at(-1)).toMatchObject({ op: 'backup', rowId: 'postgres', input: { format: 'custom' }, processId });
  // Stopping the process requires the row operation's grant (`service:backup`), not `service:put`.
  await expect(fx.stopProcess!.handle({ process: answered.process }, bob, 'c1'))
    .rejects.toThrow(/needs service:backup/);
});

it('updates offered rowOperations live when state changes and refuses invocations once no longer offered', async () => {
  const fx = served();
  const ana = holding(['service:get', 'service:migrate'], 'ana');
  await fx.snapshot(ana);

  // Stop `postgres`: `migrate` has `offered: (r) => r.status === 'running'`, so it disappears.
  fx.liveMap.set('postgres', { status: 'stopped' });
  fx.handle.changed(undefined, 'postgres');
  await new Promise((resolve) => setTimeout(resolve, 10));

  const last = fx.published.at(-1)?.action as ServedRow | undefined;
  expect(last?.id).toBe('postgres');
  expect(last?.operations).not.toContain('unit/migrate');
  expect(last?.rowOperations?.map((one) => one.id)).toEqual(['unit/backup']);

  // Invoking `unit/migrate` now is refused even though the client previously saw it.
  await expect(fx.method.handle(
    { channel: 'x-ahpd-services://', operationId: 'unit/migrate', target: { id: 'postgres' }, input: { target: '20261224' } },
    ana,
    'c1',
  )).rejects.toThrow('No operation called unit/migrate');
});

it('enforces instance ownership and supports relayed calls via ahpd.actsFor', async () => {
  const fx = served({ instances: true });
  fx.handle.addInstance({ id: 'ana-box', title: 'Ana Box', owner: 'user:ana' });
  const ana = holding(['service:migrate'], 'ana');
  const bob = holding(['service:migrate'], 'bob');
  const bot: Principal = { id: 'bot', plugin: 'bot', roles: [], can: () => false };

  // Bob cannot see or invoke operations on Ana's instance even if he holds `service:migrate`.
  expect(await fx.method.authorize?.(
    { channel: 'x-ahpd-services://', operationId: 'unit/migrate', target: { id: 'ana-box/postgres' } },
    bob,
  )).toBe(false);
  await expect(fx.method.handle(
    { channel: 'x-ahpd-services://', operationId: 'unit/migrate', target: { id: 'ana-box/postgres' }, input: { target: '1' } },
    bob,
    'c1',
  )).rejects.toThrow('No operation called unit/migrate');

  // Bot relaying for Ana with a valid per-call proof succeeds on Ana's instance.
  const proof = fx.relayAuthority.mint('bot', 'user:ana');
  const params = {
    channel: 'x-ahpd-services://',
    operationId: 'unit/migrate',
    target: { id: 'ana-box/postgres' },
    input: { target: '20261224' },
    _meta: { [ACTS_FOR_META]: 'user:ana', [ACTS_FOR_PROOF_META]: proof },
  };
  expect(await fx.method.authorize?.(params, bot)).toBe(true);
  await fx.method.handle(params, bot, 'c1');
  expect(fx.calls.at(-1)).toMatchObject({
    op: 'migrate',
    rowId: 'postgres',
    instance: 'ana-box',
    caller: { owner: 'user:ana', actor: 'plugin:bot' },
  });

  // Bot relaying for Bob (who cannot read Ana's instance) is refused even with a valid proof.
  const bobProof = fx.relayAuthority.mint('bot', 'user:bob');
  await expect(fx.method.handle({
    channel: 'x-ahpd-services://',
    operationId: 'unit/migrate',
    target: { id: 'ana-box/postgres' },
    input: { target: '20261224' },
    _meta: { [ACTS_FOR_META]: 'user:bob', [ACTS_FOR_PROOF_META]: bobProof },
  }, bot, 'c1')).rejects.toMatchObject({ code: -32009 });

  // Ana herself invokes cleanly.
  await fx.method.handle(
    { channel: 'x-ahpd-services://', operationId: 'unit/migrate', target: { id: 'ana-box/postgres' }, input: { target: '20261224' } },
    ana,
    'c1',
  );
  expect(fx.calls.at(-1)).toMatchObject({ op: 'migrate', rowId: 'postgres', instance: 'ana-box' });
});

it('drops invalid row operations with warnings without breaking the rest of the row or list', async () => {
  const fx = served({
    withProcesses: false,
    rowOperations: (row) => {
      if (row.id === 'redis') throw new Error('broken manifest');
      if (row.id !== 'postgres') return [];
      return [
        { id: 'create', grant: 'service:custom' }, // reserved host id
        { id: 'start', grant: 'service:custom' }, // reserved host id
        { id: 'reload', grant: 'service:custom' }, // collides with kind operation
        { id: 'ping', grant: 'service:custom' }, // collides with registerOperation
        { id: 'bad/slash', grant: 'service:custom' }, // slash in id
        { id: 'no-grant' }, // missing explicit grant
        { id: 'wrong-subject', grant: 'chat:send' }, // cross-subject grant
        { id: 'wildcard-grant', grant: 'service:*' }, // wildcard grant
        { id: 'group-grant', grant: 'service:write' }, // group grant
        { id: 'read-member-grant', grant: 'service:get' }, // member of read group (every viewer holds it)
        { id: 'write-member-grant', grant: 'service:put' }, // member of write group (every editor holds it)
        { id: 'long-without-processes', grant: 'service:custom', long: true }, // long without processes
        { id: 'good', label: 'Good Action', grant: 'service:custom' }, // valid
        { id: 'good', label: 'Duplicate', grant: 'service:custom' }, // duplicate id
      ];
    },
  });

  const records = await fx.snapshot();
  const postgres = records.find((one) => one.id === 'postgres')!;
  const redis = records.find((one) => one.id === 'redis')!;

  expect(postgres.rowOperations).toEqual([
    { id: 'unit/good', label: 'Good Action', grant: 'service:custom', scopes: ['service'] },
  ]);
  expect(postgres.operations).toContain('unit/good');
  expect(postgres.operations).not.toContain('unit/no-grant');
  expect(postgres.operations).not.toContain('unit/wrong-subject');
  expect(postgres.operations).not.toContain('unit/wildcard-grant');
  expect(postgres.operations).not.toContain('unit/group-grant');
  expect(postgres.operations).not.toContain('unit/read-member-grant');
  expect(postgres.operations).not.toContain('unit/write-member-grant');
  expect(postgres.operations).not.toContain('unit/long-without-processes');

  // Throwing `rowOperations` on `redis` leaves `redis` listed without crashing the snapshot.
  expect(redis.id).toBe('redis');
  expect(redis).not.toHaveProperty('rowOperations');
  expect(fx.alerts.some((line) => line.includes('broken manifest'))).toBe(true);
  expect(fx.alerts.some((line) => line.includes('no-grant'))).toBe(true);
  expect(fx.alerts.some((line) => line.includes('wrong-subject'))).toBe(true);
});

it('refuses a non-function rowOperations at registerKind', () => {
  const { host } = pluginHost('bad', context());
  expect(() => host.registerKind({
    channel: 'x-ahpd-services',
    name: 'unit',
    title: 'Unit',
    schema: { type: 'object', properties: { name: { type: 'string' } } },
    rows: { list: () => [], read: () => undefined },
    invoke: () => undefined,
    rowOperations: 'nope' as never,
  })).toThrow(/registerKind.*rowOperations/);
});
