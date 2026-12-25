import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { clearFolder } from '../../../tools/holders.ts';
import {
  canForRow,
  canSomeFor,
  createHost,
  fileUsers,
  foldHostOptions,
  grantProblem,
  holds,
  holdsAny,
  isUnscopedGrant,
  loggerOf,
  matchesRowPattern,
  parseGrant,
  patternContains,
  pluginHost,
  PROCESS_STOP,
  PROCESSES,
  PROCESSES_SCHEME,
  sdkVersion,
  supportsRowPatterns,
} from '../src/index.js';
import { isGrant } from '../src/access/users.js';
import { peopleChannels } from '../src/access/people.js';
import { invokeOperation, OPERATION_COMMAND, pluginOperationChannels } from '../src/kinds/operations.js';
import { createPair } from '../src/utils/pair.js';
import type { ListKindHandle, ListProcess, ListRow, RuntimeState } from '../src/types/lists.js';
import type { LoaderContext } from '../src/types/plugin.js';
import type { Grant } from '../src/types/users.js';

const folders: string[] = [];
const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-row-grants-'));
  folders.push(dir);
  return dir;
};

afterEach(async () => {
  while (folders.length > 0) await clearFolder(folders.pop()!);
});

const loaderContext = (root: string): LoaderContext => ({
  path: root,
  paths: [root],
  version: sdkVersion(),
  hostName: 'test-host',
  configDir: root,
  log: loggerOf(() => {}),
  say: () => {},
});

const waitFor = async (check: () => boolean, timeoutMs = 2000): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  throw new Error('Timed out waiting for condition');
};

describe('row-narrowed grant parsing, matching, and exact containment', () => {
  it('parses and validates <subject>:<operation>:<pattern> on plugin list subjects and rejects unsupported scopes', () => {
    expect(parseGrant('service:control:web*')).toEqual({ subject: 'service', operation: 'control', pattern: 'web*' });
    expect(parseGrant('deploy:run:staging/*')).toEqual({ subject: 'deploy', operation: 'run', pattern: 'staging/*' });
    expect(parseGrant('service:get')).toEqual({ subject: 'service', operation: 'get' });

    for (const valid of [
      'service:get:web*',
      'service:control:web-1',
      'service:migrate:postgres-staging',
      'deploy:run:production/*',
      'todo:*:engineering/*',
      'service:read:*/web',
    ]) {
      expect(grantProblem(valid), valid).toBeUndefined();
      expect(isGrant(valid), valid).toBe(true);
      expect(isUnscopedGrant(valid), valid).toBe(false);
    }

    // Built-in host subjects and wildcard subject reject row patterns.
    for (const unsupported of [
      'chat:read:web*',
      'session:list:foo',
      'file:get:bar',
      'config:read:x',
      'user:get:ana',
      'team:get:eng',
      'project:get:app',
      'role:put:admin',
      'policy:put:*',
      'usage:get:*',
      'plugin:list:*',
      'client:read:*',
      'tunnel:put:*',
      'operation:invoke:*',
      'process:get:*',
      '*:get:web*',
      '*:*:web*',
    ]) {
      expect(grantProblem(unsupported), unsupported).toMatch(/does not support row-scoped grants/);
      expect(isGrant(unsupported), unsupported).toBe(false);
      expect(holds(new Set(['*:*']), unsupported as Grant), unsupported).toBe(false);
    }

    // Malformed patterns are rejected.
    for (const malformed of [
      'service:get:',
      'service:get:a:b',
      'service:get:web**',
      'service:get:/web',
      'service:get:web/',
      'service:get:staging//web',
      'service:get:.',
      'service:get:staging/../prod',
      'service:get:web 1',
    ]) {
      expect(grantProblem(malformed), malformed).toBeDefined();
      expect(isGrant(malformed), malformed).toBe(false);
    }

    expect(supportsRowPatterns('service')).toBe(true);
    expect(supportsRowPatterns('deploy')).toBe(true);
    expect(supportsRowPatterns('chat')).toBe(false);
    expect(supportsRowPatterns('*')).toBe(false);
  });

  it('matches segment-aware wildcards without crossing /', () => {
    expect(matchesRowPattern('web*', 'web')).toBe(true);
    expect(matchesRowPattern('web*', 'web-api')).toBe(true);
    expect(matchesRowPattern('web*', 'web-production/postgres')).toBe(false);

    expect(matchesRowPattern('staging/*', 'staging/web')).toBe(true);
    expect(matchesRowPattern('staging/*', 'staging/postgres')).toBe(true);
    expect(matchesRowPattern('staging/*', 'production/web')).toBe(false);
    expect(matchesRowPattern('staging/*', 'staging/a/b')).toBe(false);

    expect(matchesRowPattern('*/web', 'staging/web')).toBe(true);
    expect(matchesRowPattern('*/web', 'production/web')).toBe(true);
    expect(matchesRowPattern('*/web', 'web')).toBe(false);
  });

  it('enforces exact pattern containment and non-escalation in holds and holdsAny', () => {
    // Non-escalation table.
    expect(holds(new Set(['service:control']), 'service:control:web*' as Grant)).toBe(true);
    expect(holds(new Set(['service:control:web*']), 'service:control:web-1' as Grant)).toBe(true);
    expect(holds(new Set(['service:control:web*']), 'service:control:web-api*' as Grant)).toBe(true);
    expect(holds(new Set(['service:control:web*']), 'service:control:*' as Grant)).toBe(false);
    expect(holds(new Set(['service:control:web*']), 'service:control' as Grant)).toBe(false);
    expect(holds(new Set(['service:control:web*']), 'service:control:postgres' as Grant)).toBe(false);
    expect(holds(new Set(['service:control:web*']), 'service:*:web*' as Grant)).toBe(false);

    // Multi-wildcard exact containment edge cases.
    expect(patternContains('*ab*', '*a*b*')).toBe(false);
    expect(patternContains('*ab*', '*xab*')).toBe(true);
    expect(patternContains('web-*', 'web*')).toBe(false);
    expect(patternContains('web*api', 'web-*-api')).toBe(true);
    expect(patternContains('a*b*c', 'a*b-x-b*c')).toBe(true);
    expect(patternContains('staging/*', 'staging/web*')).toBe(true);
    expect(patternContains('staging/web*', 'staging/*')).toBe(false);

    // List-wide unscoped operations are never covered by row-scoped patterns, even `*`.
    expect(holds(new Set(['service:put:*']), 'service:put')).toBe(false);
    expect(holds(new Set(['service:put']), 'service:put:*' as Grant)).toBe(true);

    // Grants are additive.
    expect(holds(new Set(['service:get', 'service:get:web*']), 'service:get:postgres' as Grant)).toBe(true);
    expect(holds(new Set(['service:get:web*', 'service:get:api*']), 'service:get:api-1' as Grant)).toBe(true);
    expect(holds(new Set(['service:get:web*', 'service:get:api*']), 'service:get:postgres' as Grant)).toBe(false);

    // Groups and operation wildcards combine with row patterns.
    expect(holds(new Set(['service:read:web*']), 'service:get:web-1' as Grant)).toBe(true);
    expect(holds(new Set(['service:read:web*']), 'service:control:web-1' as Grant)).toBe(false);
    expect(holds(new Set(['service:*:web*']), 'service:control:web-1' as Grant)).toBe(true);
    expect(holds(new Set(['service:*:web*']), 'service:get:web-1' as Grant)).toBe(true);

    // `holdsAny` detects partial row read access without conflating unrelated operations.
    expect(holdsAny(new Set(['service:get:web*']), 'service:get')).toBe(true);
    expect(holdsAny(new Set(['service:read:web*']), 'service:get')).toBe(true);
    expect(holdsAny(new Set(['service:*:web*']), 'service:get')).toBe(true);
    expect(holdsAny(new Set(['service:control:web*']), 'service:get')).toBe(false);
    expect(holdsAny(new Set(['deploy:get:web*']), 'service:get')).toBe(false);
  });

  it('rejects row patterns on required-grant plugin declarations', () => {
    const dir = tempDir();
    const { host } = pluginHost('bad-plugin', loaderContext(dir));
    expect(() => host.registerChannel('x-bad', { grant: 'service:get:web*' as Grant, snapshot: () => ({}) })).toThrow(/registerChannel.*grant/);
    expect(() => host.registerMethod('x-bad/run', { grant: 'service:control:web*' as Grant, handle: async () => ({}) })).toThrow(/registerMethod.*grant/);
    host.registerList({ name: 'service', channel: 'x-ahpd-services', title: 'Services' });
    expect(() => host.registerKind({
      channel: 'x-ahpd-services',
      name: 'bad1',
      title: 'Bad 1',
      class: 'runtime',
      controlGrant: 'service:control:web*' as Grant,
      state: () => ({ status: 'stopped' }),
      schema: { type: 'object', properties: { name: { type: 'string' } } },
      rows: { list: () => [], read: () => undefined },
      invoke: () => undefined,
    })).toThrow(/controlGrant/);
    expect(() => host.registerKind({
      channel: 'x-ahpd-services',
      name: 'bad2',
      title: 'Bad 2',
      schema: { type: 'object', properties: { name: { type: 'string' } } },
      operations: [{ id: 'restart', grant: 'service:control:web*' as Grant }],
      rows: { list: () => [], read: () => undefined },
      invoke: () => undefined,
    })).toThrow(/operation restart grant/);
  });

  it('enforces non-escalation when minting tokens, creating delegations, and editing roles', async () => {
    const dir = tempDir();
    const users = fileUsers({ path: join(dir, 'users.json') });
    await users.addRole('web-ops', ['service:control:web*', 'role:write']);
    await users.add('ana', ['web-ops']);
    await users.add('boss', ['admin']);

    // Token narrowing succeeds for strict subsets and rejects escalation.
    const goodToken = await users.mintToken!('ana', { grants: ['service:control:web-1', 'service:control:web-api*'] });
    expect(goodToken.grants).toEqual(['service:control:web-1', 'service:control:web-api*']);
    await expect(users.mintToken!('ana', { grants: ['service:control:*'] })).rejects.toThrow(/does not hold/);
    await expect(users.mintToken!('ana', { grants: ['service:control'] })).rejects.toThrow(/does not hold/);
    await expect(users.mintToken!('ana', { grants: ['service:control:postgres'] })).rejects.toThrow(/does not hold/);
    await expect(users.mintToken!('ana', { grants: ['service:*:web*'] })).rejects.toThrow(/does not hold/);

    // Even admin cannot mint tokens or delegations with unsupported subjects or invalid patterns.
    await expect(users.mintToken!('boss', { grants: ['chat:read:web*'] })).rejects.toThrow(/does not support row-scoped grants/);
    await expect(users.mintToken!('boss', { grants: ['service:get:web**'] })).rejects.toThrow(/invalid row pattern/);
    await expect(users.addDelegation!({
      owner: 'user:boss',
      plugin: 'bot',
      subject: 'bot:helper',
      grants: ['chat:read:web*'],
    })).rejects.toThrow(/does not support row-scoped grants/);

    // Standing delegation narrowing enforces exact containment.
    const goodDel = await users.addDelegation!({
      owner: 'user:ana',
      plugin: 'bot',
      subject: 'bot:helper',
      grants: ['service:control:web-api*'],
    });
    expect(goodDel.grants).toEqual(['service:control:web-api*']);
    await expect(users.addDelegation!({
      owner: 'user:ana',
      plugin: 'bot',
      subject: 'bot:helper',
      grants: ['service:control:*'],
    })).rejects.toThrow(/does not hold/);

    // Editing roles via `peopleChannels` enforces non-escalation through `bounded`.
    const people = peopleChannels(users);
    try {
      const ana = (await users.principalOf!('ana'))!;
      await expect(people.methods['x-ahpd/roles/put']!.handle(
        { id: 'too-wide', record: { grants: ['service:control:*'] } },
        ana,
        'c1',
      )).rejects.toMatchObject({ code: -32009 });
      await expect(people.methods['x-ahpd/roles/put']!.handle(
        { id: 'narrow-ok', record: { grants: ['service:control:web-1'] } },
        ana,
        'c1',
      )).resolves.toBeDefined();
    }
    finally {
      people.close();
    }

    // Minted token principal exposes `can` and `canSome` intersected live with the user's roles.
    const tokPrincipal = (await users.verify(goodToken.secret))!;
    expect(canForRow(tokPrincipal, 'service:control', 'web-1')).toBe(true);
    expect(canForRow(tokPrincipal, 'service:control', 'web-api-2')).toBe(true);
    expect(canForRow(tokPrincipal, 'service:control', 'web-2')).toBe(false);
    expect(canSomeFor(tokPrincipal, 'service:control')).toBe(true);
    expect(canSomeFor(tokPrincipal, 'service:get')).toBe(false);
  });
});

describe('end-to-end host enforcement on lists, operations, delegations, processes, and reconciliation', () => {
  const buildFixture = async () => {
    const dir = tempDir();
    const users = fileUsers({ path: join(dir, 'users.json') });
    await users.addRole('all-read-web-ctrl', ['service:get', 'service:control:web*', 'service:migrate:postgres']);
    await users.addRole('web-reader', ['service:get:web*', 'service:backup:web*']);
    await users.addRole('web-ctrl-only', ['service:control:web*']);
    await users.addRole('put-wildcard', ['service:get', 'service:put:*']);
    await users.addRole('deploy-owner', ['deploy:get', 'deploy:run']);
    await users.add('ana', ['all-read-web-ctrl']);
    await users.add('ben', ['web-reader']);
    await users.add('carol', ['web-ctrl-only']);
    await users.add('dan', ['put-wildcard']);
    await users.add('eve', ['deploy-owner']);

    const anaToken = await users.mint('ana');
    const benToken = await users.mint('ben');
    const carolToken = await users.mint('carol');
    const danToken = await users.mint('dan');

    const svcRows = new Map<string, ListRow>([
      ['web-frontend', { id: 'web-frontend', record: { name: 'web-frontend' } }],
      ['web-api', { id: 'web-api', record: { name: 'web-api' } }],
      ['postgres', { id: 'postgres', record: { name: 'postgres' } }],
      ['redis', { id: 'redis', record: { name: 'redis' } }],
    ]);
    const liveMap = new Map<string, RuntimeState>([
      ['web-frontend', { status: 'stopped' }],
      ['web-api', { status: 'running' }],
      ['postgres', { status: 'stopped' }],
      ['redis', { status: 'running' }],
    ]);
    const processesMap = new Map<string, ListProcess>([
      ['ci-global', { id: 'ci-global', title: 'Global CI', lifecycle: 'running', startedAt: '2026-12-25T00:00:00Z' }],
    ]);
    const invocations: { list: string; op: string; target?: string }[] = [];
    const releaseHandles: (() => void)[] = [];
    let svcHandle!: ListKindHandle;

    const svcPlugin = pluginHost('services-plug', loaderContext(dir));
    svcPlugin.host.registerList({ name: 'service', channel: 'x-ahpd-services', title: 'Services' });
    svcPlugin.host.registerGrants('service', { operations: ['control', 'migrate', 'backup'] });
    svcHandle = svcPlugin.host.registerKind({
      channel: 'x-ahpd-services',
      name: 'unit',
      title: 'Unit',
      class: 'runtime',
      controlGrant: 'service:control',
      schema: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          status: { type: 'string', 'x-ahpd-live': true },
        },
        required: ['name'],
      },
      state: (row) => liveMap.get(row.id) ?? { status: 'stopped' },
      rowOperations: (row) => [
        ...(row.id === 'postgres' ? [{ id: 'migrate', label: 'Migrate', grant: 'service:migrate' as Grant }] : []),
        { id: 'backup', label: 'Backup', grant: 'service:backup' as Grant, long: true },
      ],
      rows: {
        list: () => [...svcRows.values()],
        read: (id) => svcRows.get(id),
      },
      processes: {
        list: () => [...processesMap.values()],
        read: (id) => processesMap.get(id),
        stop: () => {},
      },
      invoke: async (op, row, input, work) => {
        invocations.push({ list: 'service', op, ...(row === undefined ? {} : { target: row.id }) });
        if (op === 'create') {
          const name = String(input?.['name'] ?? 'created');
          svcRows.set(name, { id: name, record: { name } });
          return name;
        }
        if (op === 'start' && row !== undefined) {
          liveMap.set(row.id, { status: 'running' });
          return row.id;
        }
        if (op === 'stop' && row !== undefined) {
          liveMap.set(row.id, { status: 'stopped' });
          return row.id;
        }
        if (op === 'backup' && row !== undefined && work !== undefined) {
          processesMap.set(work.id, {
            id: work.id,
            title: `Backup ${row.id}`,
            origin: { row: row.id, operation: 'backup' },
            lifecycle: 'running',
            startedAt: '2026-12-25T01:00:00Z',
          });
          svcHandle.processChanged(work.id);
          await new Promise<void>((resolve) => {
            releaseHandles.push(resolve);
            work.signal.addEventListener('abort', () => resolve());
          });
          processesMap.set(work.id, { ...processesMap.get(work.id)!, lifecycle: work.signal.aborted ? 'stopped' : 'completed' });
          svcHandle.processChanged(work.id);
          return undefined;
        }
        return row?.id;
      },
    });

    const deployRows = new Map<string, Map<string, ListRow>>([
      ['staging', new Map([['web', { id: 'web', record: { name: 'staging-web' } }]])],
      ['production', new Map([['web', { id: 'web', record: { name: 'prod-web' } }]])],
    ]);
    const deployPlugin = pluginHost('deploy-plug', loaderContext(dir));
    deployPlugin.host.registerList({ name: 'deploy', channel: 'x-ahpd-deploys', title: 'Deploys', instances: true });
    deployPlugin.host.registerGrants('deploy', { operations: ['run'] });
    const deployHandle = deployPlugin.host.registerKind({
      channel: 'x-ahpd-deploys',
      name: 'env',
      title: 'Deploy',
      schema: { type: 'object', properties: { name: { type: 'string' } } },
      operations: [{ id: 'run', label: 'Run', grant: 'deploy:run' }],
      rows: {
        list: (_q, instance) => [...(deployRows.get(instance ?? '')?.values() ?? [])],
        read: (id, instance) => deployRows.get(instance ?? '')?.get(id),
      },
      invoke: async (op, row) => {
        invocations.push({ list: 'deploy', op, ...(row === undefined ? {} : { target: `${row.instance}/${row.id}` }) });
        return row === undefined ? undefined : `${row.instance}/${row.id}`;
      },
    });
    deployHandle.addInstance({ id: 'staging', title: 'Staging', owner: 'host' });
    deployHandle.addInstance({ id: 'production', title: 'Production', owner: 'host' });

    const botPlugin = pluginHost('bot', loaderContext(dir), { grants: ['operation:invoke'] });

    const folded = foldHostOptions(
      {
        path: dir,
        agents: [],
        users,
        grants: { operation: { operations: ['invoke'] } },
      },
      [svcPlugin.contribution, deployPlugin.contribution, botPlugin.contribution],
    );
    expect(folded.problems).toEqual([]);

    const host = createHost({
      ...folded.options,
      methods: {
        ...folded.options.methods,
        [OPERATION_COMMAND]: {
          by: 'ahpd',
          name: OPERATION_COMMAND,
          method: invokeOperation({
            channels: () => pluginOperationChannels(folded.options.channels),
            check: () => {},
            relay: {
              resolve: (ask) => host.resolveRelay(ask),
              actingFor: (owner) => host.actingFor(owner),
              mint: (plugin, owner) => host.mintRelayProof(plugin, owner),
            },
          }),
        },
      },
    });

    const connectAs = async (name: string, token?: string, pluginName?: string) => {
      const pair = createPair();
      const events: { channel: string; action: Record<string, unknown> }[] = [];
      pair.plugin.onMessage((raw) => {
        const msg = raw as { method?: string; params?: { channel?: string; action?: Record<string, unknown> } };
        if (msg.method === 'action' && msg.params?.channel !== undefined && msg.params.action !== undefined) {
          events.push({ channel: msg.params.channel, action: msg.params.action });
        }
      });

      const principal = pluginName === undefined
        ? undefined
        : Object.freeze({
          id: `plugin:${pluginName}`,
          plugin: pluginName,
          roles: Object.freeze([]),
          grants: Object.freeze(['operation:invoke'] as Grant[]),
          can: (g: Grant) => holds(new Set(['operation:invoke']), g),
          canSome: (g: Grant) => holdsAny(new Set(['operation:invoke']), g),
        });
      const isRoot = token === undefined && principal === undefined;
      pair.served(host.accept(pair.host, principal, isRoot));
      const call = (method: string, params: Record<string, unknown> = {}): Promise<unknown> =>
        pair.plugin.request(method, params);
      await call('initialize', { protocolVersions: ['1.0.0'], clientId: name });
      if (token !== undefined) {
        await call('authenticate', { resource: users.resource.resource, token });
      }
      return { call, events, close: () => pair.close() };
    };

    return {
      dir,
      users,
      host,
      svcRows,
      svcHandle,
      invocations,
      releaseHandles,
      connectAs,
      tokens: { ana: anaToken, ben: benToken, carol: carolToken, dan: danToken },
    };
  };

  it('enforces row visibility on snapshots, direct reads, live updates, operations, and live role reconciliation', async () => {
    const fx = await buildFixture();
    const ana = await fx.connectAs('c-ana', fx.tokens.ana);
    const ben = await fx.connectAs('c-ben', fx.tokens.ben);
    const carol = await fx.connectAs('c-carol', fx.tokens.carol);
    const dan = await fx.connectAs('c-dan', fx.tokens.dan);
    try {
      // 1. Snapshot visibility: Ana sees all 4 rows, Ben sees only `web*` (2 rows), Carol (control-only) is refused subscribe.
      const anaSnap = await ana.call('subscribe', { channel: 'x-ahpd-services://' }) as { snapshot: { state: { records: { id: string }[] } } };
      expect(anaSnap.snapshot.state.records.map((r) => r.id).sort()).toEqual(['postgres', 'redis', 'web-api', 'web-frontend']);

      const benSnap = await ben.call('subscribe', { channel: 'x-ahpd-services://' }) as { snapshot: { state: { records: { id: string }[] } } };
      expect(benSnap.snapshot.state.records.map((r) => r.id).sort()).toEqual(['web-api', 'web-frontend']);

      await expect(carol.call('subscribe', { channel: 'x-ahpd-services://' })).rejects.toMatchObject({ code: -32009 });

      // 2. Direct row reads (`resourceRead`): Ben can read `web-frontend` and is refused `postgres` and nonexistent `db-missing`.
      const webRead = await ben.call('resourceRead', { uri: 'service://web-frontend' }) as { data: string };
      expect(JSON.parse(webRead.data).id).toBe('web-frontend');
      await expect(ben.call('resourceRead', { uri: 'service://postgres' })).rejects.toMatchObject({ code: -32009 });
      await expect(ben.call('resourceRead', { uri: 'service://db-missing' })).rejects.toMatchObject({ code: -32009 });

      // 3. Operations: independent read vs control, row-specific operations, and list-wide `create` protection.
      await expect(ana.call(OPERATION_COMMAND, {
        channel: 'x-ahpd-services://',
        operationId: 'unit/start',
        target: { id: 'web-frontend' },
      })).resolves.toMatchObject({ id: 'web-frontend' });
      await expect(ana.call(OPERATION_COMMAND, {
        channel: 'x-ahpd-services://',
        operationId: 'unit/start',
        target: { id: 'postgres' },
      })).rejects.toMatchObject({ code: -32009 });

      // Row-specific `unit/migrate` on `postgres` succeeds for Ana (`service:migrate:postgres`).
      await expect(ana.call(OPERATION_COMMAND, {
        channel: 'x-ahpd-services://',
        operationId: 'unit/migrate',
        target: { id: 'postgres' },
      })).resolves.toMatchObject({ id: 'postgres' });

      // Carol has ONLY `service:control:web*` (no `service:get`) and can still control `web-api`, not `redis`.
      await expect(carol.call(OPERATION_COMMAND, {
        channel: 'x-ahpd-services://',
        operationId: 'unit/stop',
        target: { id: 'web-api' },
      })).resolves.toMatchObject({ id: 'web-api' });
      await expect(carol.call(OPERATION_COMMAND, {
        channel: 'x-ahpd-services://',
        operationId: 'unit/stop',
        target: { id: 'redis' },
      })).rejects.toMatchObject({ code: -32009 });

      // Dan has `service:put:*` — still cannot run list-wide `unit/create` (even with a spoofed target).
      await expect(dan.call(OPERATION_COMMAND, {
        channel: 'x-ahpd-services://',
        operationId: 'unit/create',
        input: { name: 'web-new' },
      })).rejects.toMatchObject({ code: -32009 });
      await expect(dan.call(OPERATION_COMMAND, {
        channel: 'x-ahpd-services://',
        operationId: 'unit/create',
        target: { id: 'web-new' },
        input: { name: 'web-new' },
      })).rejects.toMatchObject({ code: -32009 });

      // 4. Live updates isolate hidden rows per subscriber.
      ana.events.length = 0;
      ben.events.length = 0;
      fx.svcRows.set('postgres', { id: 'postgres', record: { name: 'postgres-v2' } });
      fx.svcHandle.changed(undefined, 'postgres');
      await waitFor(() => ana.events.some((e) => e.action['type'] === 'x-ahpd-services/changed' && e.action['id'] === 'postgres'));
      expect(ben.events.filter((e) => e.action['id'] === 'postgres')).toEqual([]);

      fx.svcRows.set('web-api', { id: 'web-api', record: { name: 'web-api-v2' } });
      fx.svcHandle.changed(undefined, 'web-api');
      await waitFor(() => ben.events.some((e) => e.action['type'] === 'x-ahpd-services/changed' && e.action['id'] === 'web-api'));

      // 5. Live role change reconciles Ana's existing subscription immediately.
      ana.events.length = 0;
      await fx.users.addRole('all-read-web-ctrl', ['service:get:web*', 'service:control:web*']);
      await waitFor(() => {
        const removed = ana.events
          .filter((e) => e.action['type'] === 'x-ahpd-services/removed')
          .map((e) => e.action['id'])
          .sort();
        return removed.length === 2 && removed[0] === 'postgres' && removed[1] === 'redis';
      });

      // Widening Ana's role back to include `postgres` pushes `added` for `postgres`.
      ana.events.length = 0;
      await fx.users.addRole('all-read-web-ctrl', ['service:get:web*', 'service:get:postgres']);
      await waitFor(() => ana.events.some((e) => e.action['type'] === 'x-ahpd-services/added' && e.action['id'] === 'postgres'));
    }
    finally {
      ana.close();
      ben.close();
      carol.close();
      dan.close();
      await fx.host.close();
    }
  });

  it('removes rows live when the tokens file is narrowed outside this process', async () => {
    const fx = await buildFixture();
    // A key kept in the tokens file, which is the file narrowed below.
    const minted = await fx.users.mintToken!('ana');
    const ana = await fx.connectAs('c-ana', minted.secret);
    try {
      const snap = await ana.call('subscribe', { channel: 'x-ahpd-services://' }) as { snapshot: { state: { records: { id: string }[] } } };
      expect(snap.snapshot.state.records.map((r) => r.id).sort()).toEqual(['postgres', 'redis', 'web-api', 'web-frontend']);
      // Let the watch settle in before the edit.
      await new Promise((resolve) => { setTimeout(resolve, 50); });
      ana.events.length = 0;
      // What another process, such as the CLI, writes: Ana's token narrowed to `web*`.
      const file = join(fx.dir, 'users.tokens.json');
      const held = JSON.parse(readFileSync(file, 'utf8')) as { tokens: { id: string; grants?: string[] }[] };
      for (const one of held.tokens) {
        if (one.id === minted.id) one.grants = ['service:get:web*'];
      }
      writeFileSync(file, JSON.stringify(held));
      await waitFor(() => {
        const removed = ana.events
          .filter((e) => e.action['type'] === 'x-ahpd-services/removed')
          .map((e) => e.action['id'])
          .sort();
        return removed.length === 2 && removed[0] === 'postgres' && removed[1] === 'redis';
      });
    }
    finally {
      ana.close();
      await fx.host.close();
    }
  });

  it('enforces row-narrowed grants on delegated bots across instances and on row-linked processes', async () => {
    const fx = await buildFixture();
    const root = await fx.connectAs('c-root');
    const ben = await fx.connectAs('c-ben', fx.tokens.ben);
    const bot = await fx.connectAs('c-bot', undefined, 'bot');
    try {
      // 1. Delegated bot with `deploy:run:staging/*` can run on `staging/web`, never `production/web`.
      const del = await fx.users.addDelegation!({
        owner: 'user:eve',
        plugin: 'bot',
        subject: 'bot:deployer',
        grants: ['deploy:get:staging/*', 'deploy:run:staging/*'],
      });

      await expect(bot.call(OPERATION_COMMAND, {
        channel: 'x-ahpd-deploys://',
        operationId: 'env/run',
        target: { id: 'staging/web' },
        _meta: { 'ahpd.delegation': del.id },
      })).resolves.toMatchObject({ id: 'web', instance: 'staging' });

      await expect(bot.call(OPERATION_COMMAND, {
        channel: 'x-ahpd-deploys://',
        operationId: 'env/run',
        target: { id: 'production/web' },
        _meta: { 'ahpd.delegation': del.id },
      })).rejects.toMatchObject({ code: -32009 });

      // Revoking Eve's role immediately shrinks the standing delegation at execution time.
      await fx.users.addRole('deploy-owner', ['deploy:get']);
      await expect(bot.call(OPERATION_COMMAND, {
        channel: 'x-ahpd-deploys://',
        operationId: 'env/run',
        target: { id: 'staging/web' },
        _meta: { 'ahpd.delegation': del.id },
      })).rejects.toMatchObject({ code: -32009 });

      // 2. Row-linked processes: start backups on `web-frontend` and `postgres` as root.
      const webBackup = await root.call(OPERATION_COMMAND, {
        channel: 'x-ahpd-services://',
        operationId: 'unit/backup',
        target: { id: 'web-frontend' },
      }) as { process: string };
      const pgBackup = await root.call(OPERATION_COMMAND, {
        channel: 'x-ahpd-services://',
        operationId: 'unit/backup',
        target: { id: 'postgres' },
      }) as { process: string };

      // Ben (`service:get:web*`, `service:backup:web*`) sees ONLY `web-frontend`'s process in `x-ahpd-processes://`.
      const procSnap = await ben.call('subscribe', { channel: PROCESSES }) as { snapshot: { state: { processes: { uri: string }[] } } };
      expect(procSnap.snapshot.state.processes.map((p) => p.uri)).toEqual([webBackup.process]);

      // Ben can subscribe to `web-frontend`'s process URI, and is refused `postgres`'s process and host-wide `ci-global`.
      await expect(ben.call('subscribe', { channel: webBackup.process })).resolves.toMatchObject({
        snapshot: { state: { process: { uri: webBackup.process } } },
      });
      await expect(ben.call('subscribe', { channel: pgBackup.process })).rejects.toMatchObject({ code: -32009 });
      await expect(ben.call('subscribe', { channel: `${PROCESSES}x-ahpd-services/unit/ci-global` })).rejects.toMatchObject({ code: -32009 });

      // Ben can stop `web-frontend`'s backup process, and is refused stopping `postgres`'s backup process.
      await expect(ben.call(PROCESS_STOP, { process: pgBackup.process })).rejects.toMatchObject({ code: -32009 });
      await expect(ben.call(PROCESS_STOP, { process: webBackup.process })).resolves.toEqual({});

      for (const release of fx.releaseHandles) release();
    }
    finally {
      root.close();
      ben.close();
      bot.close();
      await fx.host.close();
    }
  });

  it('validates ListProcess.origin.row as full canonical row key and fails closed with a warning when malformed', async () => {
    const problems: string[] = [];
    const kindProblems: string[] = [];
    const deployProcs = new Map<string, ListProcess>([
      ['ok-staging', { id: 'ok-staging', title: 'Staging deploy', origin: { row: 'staging/web', operation: 'run' }, lifecycle: 'running', startedAt: '2026-12-25T03:00:00Z' }],
      ['bad-bare', { id: 'bad-bare', title: 'Bare id on instance list', origin: { row: 'web', operation: 'run' }, lifecycle: 'running', startedAt: '2026-12-25T02:00:00Z' }],
      ['bad-traversal', { id: 'bad-traversal', title: 'Traversal', origin: { row: 'staging/..', operation: 'run' }, lifecycle: 'running', startedAt: '2026-12-25T01:00:00Z' }],
      ['no-row', { id: 'no-row', title: 'List-wide job', lifecycle: 'running', startedAt: '2026-12-25T00:00:00Z' }],
    ]);
    const svcProcs = new Map<string, ListProcess>([
      ['ok-web', { id: 'ok-web', title: 'Web unit', origin: { row: 'web-1', operation: 'control' }, lifecycle: 'running', startedAt: '2026-12-25T03:00:00Z' }],
      ['bad-slash', { id: 'bad-slash', title: 'Slash on plain list', origin: { row: 'staging/web-1', operation: 'control' }, lifecycle: 'running', startedAt: '2026-12-25T02:00:00Z' }],
    ]);
    const stopped: string[] = [];

    const { processesChannel } = await import('../src/lists/processes.js');
    const procServing = processesChannel((msg) => problems.push(msg));
    procServing.update({
      deploy: {
        name: 'deploy',
        channel: 'x-ahpd-deploys',
        title: 'Deploys',
        instances: true,
        by: 'procs-plug',
        declaredBy: ['procs-plug'],
        kinds: {
          env: {
            by: 'procs-plug',
            channel: 'x-ahpd-deploys',
            name: 'env',
            title: 'Env',
            schema: { type: 'object', properties: { name: { type: 'string' } } },
            operations: [{ id: 'run', label: 'Run', grant: 'deploy:run', long: true }],
            rows: { list: () => [], read: () => undefined },
            processes: {
              list: () => [...deployProcs.values()],
              read: (id) => deployProcs.get(id),
              stop: (id) => { stopped.push(`deploy:${id}`); },
            },
            invoke: () => undefined,
            problem: (line) => kindProblems.push(line),
          },
        },
      },
      service: {
        name: 'service',
        channel: 'x-ahpd-services',
        title: 'Services',
        by: 'procs-plug',
        declaredBy: ['procs-plug'],
        kinds: {
          unit: {
            by: 'procs-plug',
            channel: 'x-ahpd-services',
            name: 'unit',
            title: 'Unit',
            schema: { type: 'object', properties: { name: { type: 'string' } } },
            operations: [{ id: 'control', label: 'Control', grant: 'service:control', long: true }],
            rows: { list: () => [], read: () => undefined },
            processes: {
              list: () => [...svcProcs.values()],
              read: (id) => svcProcs.get(id),
              stop: (id) => { stopped.push(`service:${id}`); },
            },
            invoke: () => undefined,
            problem: (line) => kindProblems.push(line),
          },
        },
      },
    });

    const principalWith = (id: string, grants: Grant[]) => Object.freeze({
      id,
      roles: Object.freeze([]),
      can: (g: Grant) => holds(new Set(grants), g),
      canSome: (g: Grant) => holdsAny(new Set(grants), g),
    });

    const stagingReader = principalWith('staging', ['deploy:get:staging/*', 'deploy:run:staging/*']);
    const bareReader = principalWith('bare', ['deploy:get:web', 'deploy:get:*', 'deploy:run:*']);
    const unscopedDeploy = principalWith('full-deploy', ['deploy:get', 'deploy:run']);
    const slashSvcReader = principalWith('slash-svc', ['service:get:staging/*', 'service:get:web*']);
    const unscopedSvc = principalWith('full-svc', ['service:get']);

    // Instance list: `staging/*` sees ONLY `ok-staging`; `bad-bare`, `bad-traversal`, and `no-row` fail closed.
    const stagingSnap = await procServing.served.channel.snapshot(PROCESSES, stagingReader, 'c1') as { processes: { id: string }[] };
    expect(stagingSnap.processes.map((p) => p.id)).toEqual(['ok-staging']);

    // Bare `deploy:get:web` or `deploy:get:*` must NOT see `bad-bare` (missing `<instance>/`).
    const bareSnap = await procServing.served.channel.snapshot(PROCESSES, bareReader, 'c1') as { processes: { id: string }[] };
    expect(bareSnap.processes).toEqual([]);
    expect(await procServing.served.channel.authorize!(`${PROCESSES}x-ahpd-deploys/env/bad-bare`, bareReader)).toBe(false);
    expect(await procServing.method.method.authorize!({ process: `${PROCESSES}x-ahpd-deploys/env/bad-bare` }, bareReader)).toBe(false);

    // Unscoped `deploy:get` and `deploy:run` still see and can stop all deploy processes.
    const fullDeploySnap = await procServing.served.channel.snapshot(PROCESSES, unscopedDeploy, 'c1') as { processes: { id: string }[] };
    expect(fullDeploySnap.processes.map((p) => p.id).sort()).toEqual(['bad-bare', 'bad-traversal', 'no-row', 'ok-staging']);
    expect(await procServing.method.method.handle({ process: `${PROCESSES}x-ahpd-deploys/env/bad-bare` }, unscopedDeploy, 'c1')).toEqual({});
    expect(stopped).toEqual(['deploy:bad-bare']);

    // Plain list (`instances: false`): `bad-slash` fails closed (only `ok-web` visible to narrowed readers; both visible to unscoped `service:get`).
    const svcSnap = await procServing.served.channel.snapshot(PROCESSES, slashSvcReader, 'c1') as { processes: { id: string }[] };
    expect(svcSnap.processes.map((p) => p.id)).toEqual(['ok-web']);
    expect(await procServing.served.channel.authorize!(`${PROCESSES}x-ahpd-services/unit/bad-slash`, slashSvcReader)).toBe(false);

    const fullSvcSnap = await procServing.served.channel.snapshot(PROCESSES, unscopedSvc, 'c1') as { processes: { id: string }[] };
    expect(fullSvcSnap.processes.map((p) => p.id).sort()).toEqual(['bad-slash', 'ok-web']);

    // Warnings were emitted once per malformed `(kind, processId, origin.row)` on both kind and host problem sinks.
    const badBareWarnings = problems.filter((line) => line.includes('bad-bare') && line.includes('<instance>/<id>'));
    const badTraversalWarnings = problems.filter((line) => line.includes('bad-traversal') && line.includes('..'));
    const badSlashWarnings = problems.filter((line) => line.includes('bad-slash') && line.includes('no /'));
    expect(badBareWarnings).toHaveLength(1);
    expect(badTraversalWarnings).toHaveLength(1);
    expect(badSlashWarnings).toHaveLength(1);
    expect(kindProblems).toHaveLength(3);
  });
});
