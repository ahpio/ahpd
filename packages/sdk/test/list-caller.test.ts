import { loggerOf } from '../src/log.js';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, expect, it, vi } from 'vitest';
import { invokeOperation, OPERATION_COMMAND, pluginOperationChannels } from '../src/kinds/operations.js';
import { PROCESSES, PROCESSES_SCHEME } from '../src/lists/processes.js';
import { foldHostOptions, pluginHost } from '../src/plugins/plugins.js';
import { sdkVersion } from '../src/version.js';
import type { HostOptions } from '../src/types/host.js';
import type { ListProcess, ListRow, OperationCaller } from '../src/types/lists.js';
import type { Contribution, LoaderContext, ServedChannel } from '../src/types/plugin.js';
import type { Owner } from '../src/types/usage.js';
import type { Principal, Users } from '../src/types/users.js';
import { claude, createHost, hello, machine, peer, resetSdk, settle as hostSettle } from './support/host.js';

vi.mock('@anthropic-ai/claude-agent-sdk', async () => (await import('./support/claude-sdk.js')).fake);

beforeEach(resetSdk);

/*
 * A list operation hands its kind, added operation, runtime hook and process
 * the caller the host already knows: a signed-in person, a plugin, the root
 * connection, or nobody on a host with no users directory.
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const root = '/nonexistent-list-caller';
const context = (): LoaderContext => ({ path: root, paths: [root], version: sdkVersion(), hostName: 'box-1', configDir: root, log: loggerOf(() => {}), say: () => {} });

const user = (id: string, grants: string[]): Principal => ({
  id,
  roles: ['ops'],
  memberships: ['eng'],
  token: 'tok-secret-id',
  keyScope: 'eng/web',
  keyMeta: { env: 'prod' },
  folders: ['/srv/private'],
  askRules: ['folder:/srv/private'],
  teams: [{ id: 'eng' }],
  projects: [{ id: 'web' }],
  can: (grant: string) => grants.includes(grant),
});
const pluginPrincipal = (name: string, grants: string[]): Principal => ({
  id: name, plugin: name, roles: [], can: (grant: string) => grants.includes(grant),
});

interface RecordedCall {
  where: string;
  caller: OperationCaller | undefined;
  workCaller?: OperationCaller | undefined;
}

function served() {
  const calls: RecordedCall[] = [];
  const kindProcesses = new Map<string, ListProcess>([
    ['external-1', { id: 'external-1', title: 'External', startedBy: 'user:bo', lifecycle: 'completed', startedAt: '2026-12-23T00:00:00Z' }],
  ]);
  const deployProcesses = new Map<string, ListProcess>();
  const rows: ListRow[] = [{ id: 'web', record: { name: 'web' } }];
  let webRunning = false;

  const { host: svcHost, contribution: svcContribution } = pluginHost('svc', context());
  svcHost.registerList({ name: 'service', channel: 'x-ahpd-services', title: 'Services' });
  svcHost.registerKind({
    channel: 'x-ahpd-services',
    name: 'compose',
    title: 'process-compose',
    class: 'runtime',
    stopOnClose: true,
    schema: { type: 'object', properties: { name: { type: 'string' } } },
    operations: [
      { id: 'reload', label: 'Reload' },
      { id: 'check', label: 'Check', long: true },
    ],
    rows: { list: () => rows, read: (id) => rows.find((one) => one.id === id) },
    processes: { list: () => [...kindProcesses.values()], read: (id) => kindProcesses.get(id) },
    state: () => ({ status: webRunning ? 'running' : 'stopped', ...(webRunning ? { processId: 'web' } : {}) }),
    invoke: async (operation, row, _input, work, caller) => {
      calls.push({ where: `kind:${operation}`, caller, ...(work === undefined ? {} : { workCaller: work.caller }) });
      if (operation === 'start' && row !== undefined) {
        webRunning = true;
        kindProcesses.set('web', {
          id: 'web', origin: { row: row.id, operation: 'start' }, lifecycle: 'running', startedAt: '2026-12-23T02:00:00Z',
          ...(caller?.owner === undefined ? {} : { startedBy: caller.owner }),
        });
      }
      if (operation === 'stop') {
        webRunning = false;
      }
      if (operation === 'check' && work !== undefined) {
        // Deliberately omit `startedBy` on the kind's record to verify the host supplies it.
        kindProcesses.set(work.id, { id: work.id, origin: { row: row!.id, operation: 'check' }, lifecycle: 'completed', startedAt: '2026-12-23T01:00:00Z' });
      }
      return undefined;
    },
  });

  const { host: deployHost, contribution: deployContribution } = pluginHost('@acme/deploy', context());
  deployHost.registerOperation({
    channel: 'x-ahpd-services',
    kinds: ['compose'],
    operation: { id: 'deploy', label: 'Deploy', long: true, grant: 'service:deploy' },
    processes: { list: () => [...deployProcesses.values()], read: (id) => deployProcesses.get(id) },
    invoke: async (row, _input, work, caller) => {
      calls.push({ where: 'added:deploy', caller, ...(work === undefined ? {} : { workCaller: work.caller }) });
      deployProcesses.set(work!.id, { id: work!.id, origin: { row: row!.id, operation: 'deploy' }, lifecycle: 'completed', startedAt: '2026-12-23T03:00:00Z' });
    },
  });
  deployHost.registerOperation({
    channel: 'x-ahpd-services',
    operation: { id: 'audit', label: 'Audit' },
    invoke: (_row, _input, _work, caller) => {
      calls.push({ where: 'added:audit', caller });
    },
  });

  const folded = foldHostOptions(
    { path: root, agents: [], grants: { operation: { operations: ['invoke'] }, service: { operations: ['deploy'] } } },
    [svcContribution, deployContribution],
  );
  expect(folded.problems).toEqual([]);
  const method = invokeOperation({ channels: () => pluginOperationChannels(folded.options.channels), check: () => {} });
  const processes = folded.options.channels![PROCESSES_SCHEME] as ServedChannel;
  const invoke = (
    operationId: string,
    extra: Record<string, unknown>,
    reader: Principal | undefined,
    owner?: Owner,
  ) => method.handle({ channel: 'x-ahpd-services://', operationId, ...extra }, reader, 'c1', owner);
  const settle = async (): Promise<void> => { for (let n = 0; n < 10; n += 1) await Promise.resolve(); };
  return { folded, invoke, processes, calls, settle };
}

it('passes a frozen, narrowed caller to short kind and added operations without leaking Principal internals', async () => {
  const { invoke, calls } = served();
  const ana = user('ana', ['service:put']);
  const bot = pluginPrincipal('bot', ['service:put']);

  await invoke('compose/reload', { target: { id: 'web' } }, ana);
  await invoke('compose/reload', { target: { id: 'web' } }, bot);
  await invoke('compose/reload', { target: { id: 'web' } }, undefined, 'root:box-1');
  await invoke('compose/reload', { target: { id: 'web' } }, undefined);
  await invoke('deploy/audit', {}, ana);

  expect(calls.map(({ where, caller }) => ({
    where,
    owner: caller?.owner,
    id: caller?.id,
    roles: caller?.roles,
    memberships: caller?.memberships,
    hasCan: typeof caller?.can === 'function',
  }))).toEqual([
    { where: 'kind:reload', owner: 'user:ana', id: 'ana', roles: ['ops'], memberships: ['eng'], hasCan: true },
    { where: 'kind:reload', owner: 'plugin:bot', id: 'bot', roles: [], memberships: [], hasCan: true },
    { where: 'kind:reload', owner: 'root:box-1', id: undefined, roles: undefined, memberships: undefined, hasCan: false },
    { where: 'kind:reload', owner: undefined, id: undefined, roles: undefined, memberships: undefined, hasCan: false },
    { where: 'added:audit', owner: 'user:ana', id: 'ana', roles: ['ops'], memberships: ['eng'], hasCan: true },
  ]);

  const userCaller = calls[0]!.caller!;
  expect(userCaller.can?.('service:put')).toBe(true);
  expect(userCaller.can?.('service:command')).toBe(false);
  expect(Object.isFrozen(userCaller)).toBe(true);
  expect(Object.isFrozen(userCaller.roles)).toBe(true);
  expect(Object.isFrozen(userCaller.memberships)).toBe(true);
  // None of the host-internal Principal fields leak onto OperationCaller.
  for (const forbidden of ['reader', 'token', 'keyScope', 'keyMeta', 'keyLimits', 'folders', 'askRules', 'teams', 'projects']) {
    expect(userCaller).not.toHaveProperty(forbidden);
  }
  expect(Object.isFrozen(calls[2]!.caller)).toBe(true);
});

it('passes caller into long kind and added operations, exposes it on ProcessWork, and surfaces startedBy on processes', async () => {
  const { invoke, processes, calls, settle } = served();
  const ana = user('ana', ['service:put', 'service:deploy']);
  const bot = pluginPrincipal('bot', ['service:deploy']);

  const { process: checkUri } = await invoke('compose/check', { target: { id: 'web' } }, ana) as { process: string };
  const { process: deployUri } = await invoke('compose/deploy', { target: { id: 'web' } }, bot) as { process: string };
  await settle();

  expect(calls.map(({ where, caller, workCaller }) => ({
    where,
    owner: caller?.owner,
    id: caller?.id,
    sameObject: caller === workCaller,
  }))).toEqual([
    { where: 'kind:check', owner: 'user:ana', id: 'ana', sameObject: true },
    { where: 'added:deploy', owner: 'plugin:bot', id: 'bot', sameObject: true },
  ]);

  expect(await processes.channel.snapshot(checkUri, undefined, 'c1')).toMatchObject({
    process: { uri: checkUri, startedBy: 'user:ana' },
  });
  expect(await processes.channel.snapshot(deployUri, undefined, 'c1')).toMatchObject({
    process: { uri: deployUri, startedBy: 'plugin:bot' },
  });
  // A process whose kind already recorded startedBy keeps its own value.
  const all = await processes.channel.snapshot(PROCESSES, undefined, 'c1') as { processes: { id: string; startedBy?: string }[] };
  expect(all.processes.find((one) => one.id === 'external-1')?.startedBy).toBe('user:bo');
});

it('passes caller to runtime start and stop via invoke, and passes undefined when the host closes with stopOnClose', async () => {
  const { folded, invoke, processes, calls, settle } = served();
  const ana = user('ana', ['service:put']);

  const startedRow = await invoke('compose/start', { target: { id: 'web' } }, ana) as { process?: { uri: string } };
  await settle();
  expect(startedRow.process?.uri).toBe('x-ahpd-processes://x-ahpd-services/compose/web');
  expect(await processes.channel.snapshot(startedRow.process!.uri, undefined, 'c1')).toMatchObject({
    process: { uri: startedRow.process!.uri, startedBy: 'user:ana' },
  });

  await invoke('compose/stop', { target: { id: 'web' } }, undefined, 'root:box-1');
  await settle();

  // Start again, then close the host so stop runs without a caller.
  await invoke('compose/start', { target: { id: 'web' } }, ana);
  await settle();
  for (const one of folded.options.closers ?? []) await one.close();

  expect(calls.map(({ where, caller }) => ({
    where,
    owner: caller?.owner,
    id: caller?.id,
  }))).toEqual([
    { where: 'kind:start', owner: 'user:ana', id: 'ana' },
    { where: 'kind:stop', owner: 'root:box-1', id: undefined },
    { where: 'kind:start', owner: 'user:ana', id: 'ana' },
    { where: 'kind:stop', owner: undefined, id: undefined },
  ]);
});

it('forwards user, plugin, root and anonymous callers end to end through createHost', async () => {
  const seen: (OperationCaller | undefined)[] = [];
  const makePlugin = (): Contribution => {
    const { host, contribution } = pluginHost('todos', context(), { contracts: { lists: ['todo'], kinds: ['todo'] } });
    host.registerList({ name: 'todo', channel: 'x-ahpd-todos', title: 'Todos' });
    host.registerKind({
      channel: 'x-ahpd-todos',
      name: 'todo',
      title: 'Todo',
      schema: { type: 'object', properties: { title: { type: 'string' } } },
      rows: { list: () => [], read: () => undefined },
      invoke: (_operation, _row, _input, _work, caller) => { seen.push(caller); return undefined; },
    });
    return contribution;
  };

  const makeHost = (users?: Users) => {
    let held: HostOptions | undefined;
    const base: HostOptions = {
      path: HERE,
      hostName: 'box-1',
      agents: [claude({ paths: [HERE] })],
      ...machine(),
      ...(users === undefined ? {} : { users }),
      grants: { operation: { operations: ['invoke'] } },
      methods: {
        [OPERATION_COMMAND]: {
          by: 'ahpd',
          name: OPERATION_COMMAND,
          method: invokeOperation({ channels: () => pluginOperationChannels(held?.channels), check: () => {} }),
        },
      },
    };
    const folded = foldHostOptions(base, [makePlugin()]);
    expect(folded.problems).toEqual([]);
    held = folded.options;
    return createHost(held);
  };

  const directory: Users = {
    resource: { resource: 'ahpd://users', kind: 'bearer' },
    verify: async () => undefined,
    list: async () => [],
    grantsOfRoles: async () => [],
    grantsOfPerson: async () => undefined,
    add: async () => {},
    roles: async () => [],
    addRole: async () => {},
    removeRole: async () => false,
    teams: async () => [],
    projects: async () => [],
    addTeam: async () => {},
    addProject: async () => {},
    removeTeam: async () => false,
    removeProject: async () => false,
    remove: async () => false,
    mint: async () => 'token',
  };

  const guarded = makeHost(directory);
  const ana = user('ana', ['operation:invoke', 'todo:put']);
  const bot = pluginPrincipal('bot', ['operation:invoke', 'todo:put']);

  const callOn = async (host: ReturnType<typeof createHost>, principal?: Principal, asRoot?: boolean) => {
    const client = host.accept(peer(), principal, asRoot);
    await client.handle(hello(['0.9.0'], { clientId: 'c1' }));
    await client.handle({ method: OPERATION_COMMAND, params: { channel: 'x-ahpd-todos://', operationId: 'todo/create', input: { title: 'x' } } });
    await hostSettle();
  };

  await callOn(guarded, ana);
  await callOn(guarded, bot);
  await callOn(guarded, undefined, true);
  await callOn(makeHost(undefined), undefined, true);

  expect(seen.map((caller) => (caller === undefined ? undefined : {
    owner: caller.owner,
    id: caller.id,
    roles: caller.roles,
    memberships: caller.memberships,
    hasCan: typeof caller.can === 'function',
  }))).toEqual([
    { owner: 'user:ana', id: 'ana', roles: ['ops'], memberships: ['eng'], hasCan: true },
    { owner: 'plugin:bot', id: 'bot', roles: [], memberships: [], hasCan: true },
    { owner: 'root:box-1', id: undefined, roles: undefined, memberships: undefined, hasCan: false },
    undefined,
  ]);
  expect(seen[0]).not.toHaveProperty('token');
  expect(seen[0]).not.toHaveProperty('folders');
});
