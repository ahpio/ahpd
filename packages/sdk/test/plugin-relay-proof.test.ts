import { loggerOf } from '../src/log.js';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRelayAuthority } from '../src/access/relay.js';
import { delegationMethods } from '../src/access/delegations.js';
import { fileUsers } from '../src/access/users.js';
import { invokeOperation, OPERATION_COMMAND, pluginOperationChannels } from '../src/kinds/operations.js';
import { PROCESSES_SCHEME } from '../src/lists/processes.js';
import { foldHostOptions, pluginHost } from '../src/plugins/plugins.js';
import { ACTS_FOR_META, ACTS_FOR_PROOF_META, DELEGATION_META } from '../src/sessions/actsfor.js';
import { PARTICIPANT_META } from '../src/conversations/participants.js';
import { memorySessions } from '../src/sessions/sessions.js';
import { sdkVersion } from '../src/version.js';
import type { Host, HostOptions, HostTool, ToolCall } from '../src/types/host.js';
import type { ListProcess, ListRow, OperationCaller } from '../src/types/lists.js';
import type { LoaderContext, ServedChannel } from '../src/types/plugin.js';
import type { Delegation, Grant, Principal } from '../src/types/users.js';
import type { Vault } from '../src/types/vault.js';
import { builtServer, claude, createHost, machine, resetSdk, settle as hostSettle } from './support/host.js';
import { can, directory, hello, peer, signIn } from './users-gate-helpers.js';
import { WORK } from './support/work.js';
import { clearFolder } from '../../../tools/holders.ts';

vi.mock('@anthropic-ai/claude-agent-sdk', async () => (await import('./support/claude-sdk.js')).fake);

const dirs: string[] = [];
const tempDir = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
};

beforeEach(resetSdk);
afterEach(() => {
  for (const dir of dirs.splice(0)) clearFolder(dir);
});

const context = (dir: string, hasUsers = true): LoaderContext => ({
  path: dir, paths: [dir], version: sdkVersion(), hostName: 'box-1', configDir: dir, hasUsers, log: loggerOf(() => {}), say: () => {},
});

const outcome = (asked: Promise<unknown>): Promise<unknown> =>
  asked.then((result) => ({ result }), (error: { message: string; code?: number }) => ({ refused: error.message, code: error.code }));

it('mints and verifies per-call proofs and resolves subject- and grant-scoped delegations', async () => {
  let now = 1_000_000;
  const store = new Map<string, Delegation>();
  const relay = createRelayAuthority({
    ttlMs: 60_000,
    now: () => now,
    users: {
      delegationOf: (id) => store.get(id),
      delegations: async (filter) => [...store.values()].filter((one) =>
        (filter?.owner === undefined || one.owner === filter.owner)
        && (filter?.plugin === undefined || one.plugin === filter.plugin)
        && (filter?.subject === undefined || one.subject === filter.subject),
      ),
    },
  });

  const proof = relay.mint('bot', 'user:ana');
  expect(proof).toBeDefined();
  expect(relay.mint('bot', 'root:box-1')).toBeUndefined();

  // Per-call proof works for exact (plugin, user:<id>) and refuses tampering / cross-plugin / expiry / root.
  expect((await relay.resolve({ plugin: 'bot', owner: 'user:ana', proof })).ok).toBe(true);
  expect((await relay.resolve({ plugin: 'other', owner: 'user:ana', proof })).ok).toBe(false);
  expect((await relay.resolve({ plugin: 'bot', owner: 'user:bob', proof })).ok).toBe(false);
  expect((await relay.resolve({ plugin: 'bot', owner: 'user:ana', proof: `${proof!}x` })).ok).toBe(false);
  expect((await relay.resolve({ plugin: 'bot', owner: 'root:box-1', proof })).ok).toBe(false);
  now += 60_001;
  expect((await relay.resolve({ plugin: 'bot', owner: 'user:ana', proof })).ok).toBe(false);

  // Scoped delegation: bound to plugin, subject, grants and optional agents.
  const del: Delegation = {
    id: 'dlg_1', owner: 'user:ana', plugin: 'bot', subject: 'bot:nightly-review',
    grants: ['session:create'], agents: ['pi-reviewer'], created: now,
  };
  store.set(del.id, del);

  // Matching id + subject + grant + agent succeeds.
  expect(await relay.resolve({
    plugin: 'bot', delegationId: 'dlg_1', subject: 'bot:nightly-review', grant: 'session:create', agent: 'pi-reviewer',
  })).toMatchObject({ ok: true, relay: { mode: 'delegation', owner: 'user:ana', delegation: del } });

  // Different subject (another bot in the same plugin) is refused.
  expect((await relay.resolve({
    plugin: 'bot', delegationId: 'dlg_1', subject: 'bot:other', grant: 'session:create',
  })).ok).toBe(false);

  // Unlisted grant (`vault:read` or `service:deploy`) is refused.
  expect((await relay.resolve({
    plugin: 'bot', delegationId: 'dlg_1', subject: 'bot:nightly-review', grant: 'vault:read',
  })).ok).toBe(false);

  // Unlisted agent is refused.
  expect((await relay.resolve({
    plugin: 'bot', delegationId: 'dlg_1', subject: 'bot:nightly-review', grant: 'session:create', agent: 'claude',
  })).ok).toBe(false);

  // No plugin-wide wildcard without a subject or delegation id.
  expect((await relay.resolve({ plugin: 'bot', owner: 'user:ana', grant: 'session:create' })).ok).toBe(false);
});

it('stores dlg_ delegations in users.delegations.json beside users.json, supports multiple grants per bot, and fails closed', async () => {
  const dir = tempDir('ahpd-delegations-');
  const usersPath = join(dir, 'users.json');
  const delegationsPath = join(dir, 'users.delegations.json');
  const users = fileUsers({ path: usersPath });
  await users.addTeam('eng');
  await users.addProject('ahpd');
  await users.add('ana', ['member'], { memberships: ['eng:ahpd'] });
  await users.add('bo', ['member']);
  await users.add('admin', ['admin']);
  await users.addRole('limited-admin', ['user:read', 'user:write']);
  await users.add('helper', ['limited-admin']);

  const usersBefore = readFileSync(usersPath, 'utf8');
  const methods = delegationMethods(users);
  const anaPrincipal: Principal = { id: 'ana', roles: ['member'], can: can(['session:create', 'session:read', 'session:write']) };
  const boPrincipal: Principal = { id: 'bo', roles: ['member'], can: can(['session:create', 'session:read']) };
  const helperPrincipal: Principal = { id: 'helper', roles: ['limited-admin'], can: can(['user:read', 'user:write']) };
  const mintedPrincipal: Principal = { id: 'ana', roles: ['member'], token: 'tok-1', can: can(['session:create']) };
  const pluginPrincipal: Principal = { id: 'plugin:bot', plugin: 'bot', roles: [], can: can(['*:*']) };

  // Ana grants `bot:nightly-review` narrowed authority; users.json itself is untouched!
  const { delegation: anaDel } = await methods['x-ahpd/delegations/add']!.handle({
    plugin: 'bot', subject: 'bot:nightly-review', grants: ['session:create', 'session:read'], scope: 'eng:ahpd', agents: ['claude'],
  }, anaPrincipal, 'c1', 'user:ana') as { delegation: Delegation };
  expect(anaDel.id).toMatch(/^dlg_[0-9a-f]{16}$/);
  expect(existsSync(delegationsPath)).toBe(true);
  expect(readFileSync(usersPath, 'utf8')).toBe(usersBefore);

  // Bo grants the SAME bot a second delegation of their own — one bot holds grants from multiple users.
  const { delegation: boDel } = await methods['x-ahpd/delegations/add']!.handle({
    plugin: 'bot', subject: 'bot:nightly-review', grants: ['session:create'],
  }, boPrincipal, 'c1', 'user:bo') as { delegation: Delegation };
  expect(boDel.id).toMatch(/^dlg_/);
  expect(boDel.id).not.toBe(anaDel.id);

  // Cannot delegate a grant the user does not hold (`vault:read` or `*:*`).
  await expect(methods['x-ahpd/delegations/add']!.handle({
    plugin: 'bot', subject: 'bot:nightly-review', grants: ['*:*'],
  }, anaPrincipal, 'c1', 'user:ana')).rejects.toThrow(/\*:\*/);

  // Plugins and minted tokens cannot manage delegations.
  await expect(methods['x-ahpd/delegations/add']!.handle({
    plugin: 'bot', subject: 'bot:nightly-review', grants: ['session:create'], owner: 'user:ana',
  }, pluginPrincipal, 'c1', 'plugin:bot')).rejects.toThrow(/plugin may not/);
  await expect(methods['x-ahpd/delegations/add']!.handle({
    plugin: 'bot', subject: 'bot:nightly-review', grants: ['session:create'],
  }, mintedPrincipal, 'c1', 'user:ana')).rejects.toThrow(/minted token/);

  // Non-root cannot delegate root:, bounded admin cannot delegate for admin.
  await expect(methods['x-ahpd/delegations/add']!.handle({
    plugin: 'bot', subject: 'bot:sys', grants: ['session:create'], owner: 'root:box-1',
  }, helperPrincipal, 'c1', 'user:helper')).rejects.toThrow(/\*:\*/);
  await expect(methods['x-ahpd/delegations/add']!.handle({
    plugin: 'bot', subject: 'bot:sys', grants: ['session:create'], owner: 'user:admin',
  }, helperPrincipal, 'c1', 'user:helper')).rejects.toThrow();

  // Root can delegate root:<host> with explicit narrowed grants.
  const { delegation: rootDel } = await methods['x-ahpd/delegations/add']!.handle({
    plugin: 'bot', subject: 'bot:sys', grants: ['session:create'], owner: 'root:box-1',
  }, undefined, 'c1', 'root:box-1') as { delegation: Delegation };
  expect((await users.delegationOf!(rootDel.id))?.owner).toBe('root:box-1');

  // Ana cannot revoke Bo's delegation; Ana can revoke her own without touching Bo's.
  await expect(methods['x-ahpd/delegations/remove']!.handle({ id: boDel.id }, anaPrincipal, 'c1', 'user:ana')).rejects.toThrow(/user:write/);
  expect(await methods['x-ahpd/delegations/remove']!.handle({ id: anaDel.id }, anaPrincipal, 'c1', 'user:ana')).toEqual({ removed: true });
  expect(await users.delegationOf!(anaDel.id)).toBeUndefined();
  expect(await users.delegationOf!(boDel.id)).toBeDefined();

  // Removing Bo clears Bo's delegations too.
  await users.remove('bo');
  expect(await users.delegationOf!(boDel.id)).toBeUndefined();

  // Corrupt delegations file fails closed to empty without breaking users.json sign-in.
  writeFileSync(delegationsPath, '{not json', 'utf8');
  expect(await users.delegationOf!(rootDel.id)).toBeUndefined();
  expect((await users.list()).some((one) => one.id === 'ana')).toBe(true);
});

it('enforces dlg_ delegation (subject, agents, scope, live grant intersection) and per-call proofs on createSession and ToolCall', async () => {
  const dir = tempDir('ahpd-relay-session-');
  const users = fileUsers({ path: join(dir, 'users.json') });
  await users.addTeam('eng');
  await users.addProject('ahpd');
  await users.addRole('ops', ['session:create', 'session:read', 'session:write', 'chat:*', 'x-relay:go']);
  await users.addRole('readonly', ['session:read', 'x-relay:go']);
  await users.add('ana', ['ops'], { memberships: ['eng:ahpd'] });
  const anaToken = await users.mint('ana');

  let receivedMethodProof: string | undefined;
  let receivedToolProof: string | undefined;
  const auditLines: string[] = [];

  const probeTool: HostTool = {
    definition: { name: 'probe_proof', description: 'inspect ToolCall.proof', inputSchema: { type: 'object', properties: {} } },
    run: (_input: Record<string, unknown>, at: ToolCall) => {
      receivedToolProof = at.proof;
      return JSON.stringify({ hasProof: at.proof !== undefined });
    },
  };

  const { host: botPlugin, contribution: botContrib } = pluginHost('bot', context(dir), { grants: ['session:*', 'chat:*'] });
  botPlugin.registerGrants('x-relay', { operations: ['go'] });
  botPlugin.registerMethod('x-relay/go', {
    grant: 'x-relay:go',
    handle: (_params, _reader, _client, _owner, proof) => {
      receivedMethodProof = proof;
      return { ok: true };
    },
  });
  botPlugin.registerTool(probeTool);
  const { host: otherPlugin, contribution: otherContrib } = pluginHost('other', context(dir), { grants: ['session:*', 'chat:*'] });

  const { options } = foldHostOptions({
    path: WORK, hostName: 'box-1', agents: [claude({ paths: [WORK] })], ...machine(), sessions: memorySessions(), users,
    onEvent: (line) => { auditLines.push(line); },
  }, [botContrib, otherContrib]);
  const host = createHost(options);
  for (const one of options.pluginConnects ?? []) one.host = host;

  const botConn = botPlugin.connect();
  await botConn.request('initialize', { clientId: 'bot', protocolVersions: ['0.9.0'] });
  const otherConn = otherPlugin.connect();
  await otherConn.request('initialize', { clientId: 'other', protocolVersions: ['0.9.0'] });

  // 1. Unverified createSession with actsFor is refused (both user: and root:).
  expect(await outcome(botConn.request('createSession', {
    channel: 'ahp-session:/unverified', provider: 'claude', _meta: { [ACTS_FOR_META]: 'user:ana', [PARTICIPANT_META]: 'bot:nightly' },
  }))).toMatchObject({ code: -32009 });

  // 2. Scoped delegation `dlg_...` bound to `bot:nightly`, `claude`, `eng:ahpd`.
  const del = await users.addDelegation!({
    owner: 'user:ana', plugin: 'bot', subject: 'bot:nightly', grants: ['session:create'], agents: ['claude'], scope: 'eng:ahpd',
  });

  // Another bot (`bot:other`) CANNOT use `bot:nightly`'s delegation!
  expect(await outcome(botConn.request('createSession', {
    channel: 'ahp-session:/wrong-bot', provider: 'claude',
    _meta: { [DELEGATION_META]: del.id, [PARTICIPANT_META]: 'bot:other' },
  }))).toMatchObject({ code: -32009, refused: expect.stringMatching(/bound to subject bot:nightly/) });

  // Another plugin (`other`) CANNOT use `bot`'s delegation!
  expect(await outcome(otherConn.request('createSession', {
    channel: 'ahp-session:/wrong-plugin', provider: 'claude',
    _meta: { [DELEGATION_META]: del.id },
  }))).toMatchObject({ code: -32009, refused: expect.stringMatching(/belongs to plugin bot/) });

  // Scope mismatch is refused.
  expect(await outcome(botConn.request('createSession', {
    channel: 'ahp-session:/wrong-scope', provider: 'claude', config: { scope: 'other' },
    _meta: { [DELEGATION_META]: del.id, [PARTICIPANT_META]: 'bot:nightly' },
  }))).toMatchObject({ code: -32009, refused: expect.stringMatching(/locked to eng:ahpd/) });

  // Matching `dlg_...` succeeds, logs delegation attribution, and does NOT mint an un-narrowed `ToolCall.proof` inside a delegated plugin session.
  await botConn.request('createSession', {
    channel: 'ahp-session:/delegated', provider: 'claude',
    _meta: { [DELEGATION_META]: del.id, [PARTICIPANT_META]: 'bot:nightly' },
  });
  expect(auditLines.some((line) => line.includes(`delegation=${del.id}`) && line.includes('authorized-by=user:ana') && line.includes('subject=bot:nightly'))).toBe(true);

  const delegatedServer = builtServer('host') as { tools: { name: string; handler: (input: unknown) => Promise<{ content: { text: string }[] }> }[] } | undefined;
  const delegatedProbe = delegatedServer?.tools.find((one) => one.name === 'probe_proof');
  await delegatedProbe?.handler({});
  expect(receivedToolProof).toBeUndefined();

  // 3. Live grant intersection: when Ana loses `session:create`, her existing `dlg_...` stops working IMMEDIATELY!
  await users.add('ana', ['readonly'], { memberships: ['eng:ahpd'] });
  expect(await outcome(botConn.request('createSession', {
    channel: 'ahp-session:/after-demotion', provider: 'claude',
    _meta: { [DELEGATION_META]: del.id, [PARTICIPANT_META]: 'bot:nightly' },
  }))).toMatchObject({ code: -32009, refused: expect.stringMatching(/session:create/) });

  // Restore Ana's role; per-call proof on served method AND on ToolCall inside Ana's own live session works for Ana, and no relay proof is minted for root:.
  await users.add('ana', ['ops'], { memberships: ['eng:ahpd'] });
  const anaClient = host.accept(peer());
  await hello(anaClient, 'ana');
  await anaClient.handle({ method: 'authenticate', params: { channel: 'ahp-root://', resource: users.resource['resource'], token: anaToken } });
  await anaClient.handle({ method: 'x-relay/go', params: {} });
  expect(receivedMethodProof).toBeDefined();

  // Inside Ana's own live session, `ToolCall.proof` IS minted for `bot`, letting `bot` create a group/session acting for `user:ana` without a standing delegation.
  await anaClient.handle({ method: 'createSession', params: { channel: 'ahp-session:/ana-live', provider: 'claude' } });
  const liveServer = builtServer('host') as { tools: { name: string; handler: (input: unknown) => Promise<{ content: { text: string }[] }> }[] } | undefined;
  const liveProbe = liveServer?.tools.find((one) => one.name === 'probe_proof');
  await liveProbe?.handler({});
  expect(receivedToolProof).toBeDefined();
  await botConn.request('createSession', {
    channel: 'ahp-session:/from-tool-proof', provider: 'claude',
    _meta: { [ACTS_FOR_META]: 'user:ana', [ACTS_FOR_PROOF_META]: receivedToolProof },
  });

  receivedMethodProof = 'stale';
  const rootClient = host.accept(peer(), undefined, true);
  await hello(rootClient, 'root');
  await rootClient.handle({ method: 'x-relay/go', params: {} });
  // Root gets no relay proof: a presence proof, which only `delegate` takes and no relay does.
  expect(receivedMethodProof).toMatch(/^presence\./);
  expect((await host.resolveRelay({ plugin: 'bot', owner: 'root:box-1', proof: receivedMethodProof })).ok).toBe(false);
  expect(await outcome(botConn.request('createSession', {
    channel: 'ahp-session:/from-presence', provider: 'claude',
    _meta: { [ACTS_FOR_META]: 'root:box-1', [ACTS_FOR_PROOF_META]: receivedMethodProof },
  }))).toMatchObject({ code: -32009 });

  // 4. Root delegation works only when explicitly granted; un-named plugin session still works as today.
  const rootDel = await users.addDelegation!({ owner: 'root:box-1', plugin: 'bot', subject: 'bot:sys', grants: ['session:create'] });
  await botConn.request('createSession', {
    channel: 'ahp-session:/root-del', provider: 'claude',
    _meta: { [DELEGATION_META]: rootDel.id, [PARTICIPANT_META]: 'bot:sys' },
  });
  await botConn.request('createSession', { channel: 'ahp-session:/plain', provider: 'claude' });
});

it('enforces live grant intersection, attribution, and non-escalation on relayed x-ahpd/invokeOperation', async () => {
  const dir = tempDir('ahpd-relay-op-');
  const users = fileUsers({ path: join(dir, 'users.json') });
  await users.addRole('deployer', ['service:get', 'service:put', 'service:deploy']);
  await users.addRole('viewer', ['service:get']);
  await users.add('ana', ['deployer']);

  const calls: { op: string; caller: OperationCaller | undefined }[] = [];
  const kept = new Map<string, ListProcess>();
  const rows: ListRow[] = [{ id: 'web', record: { name: 'web' } }];
  let hostRef: Host | undefined;

  const { host: svcPlugin, contribution: svcContrib } = pluginHost('services', context(dir), {
    vault: () => ({ get: async (n) => (n === 'user:ana/api-key' ? 'top-secret' : undefined), set: async () => {}, delete: async () => false, list: async () => [] }),
    resolveRelay: (ask) => hostRef!.resolveRelay(ask),
  });
  svcPlugin.registerList({ name: 'service', channel: 'x-ahpd-services', title: 'Services' });
  svcPlugin.registerGrants('service', { operations: ['deploy'] });
  svcPlugin.registerKind({
    channel: 'x-ahpd-services', name: 'systemd', title: 'systemd',
    schema: { type: 'object', properties: { name: { type: 'string' } } },
    operations: [
      { id: 'reload', label: 'Reload', grant: 'service:put' },
      { id: 'deploy', label: 'Deploy', long: true, grant: 'service:deploy' },
    ],
    rows: { list: () => rows, read: (id) => rows.find((one) => one.id === id) },
    processes: { list: () => [...kept.values()], read: (id) => kept.get(id) },
    invoke: async (op, row, _input, work, caller) => {
      calls.push({ op, caller });
      if (op === 'reload' && caller?.proof !== undefined && caller.owner?.startsWith('user:')) {
        const secret = await svcPlugin.secret('user:ana/api-key', { owner: caller.owner, proof: caller.proof });
        expect(secret).toBe('top-secret');
      }
      if (op === 'deploy' && work !== undefined) {
        kept.set(work.id, { id: work.id, origin: { row: row!.id, operation: 'deploy' }, lifecycle: 'completed' });
      }
      return undefined;
    },
  });

  const { host: botPlugin, contribution: botContrib } = pluginHost('bot', context(dir), { grants: [] });
  let held: HostOptions | undefined;
  const base: HostOptions = {
    path: WORK, hostName: 'box-1', agents: [claude({ paths: [WORK] })], ...machine(), users,
    grants: { operation: { operations: ['invoke'] } },
    methods: {
      [OPERATION_COMMAND]: {
        by: 'ahpd',
        name: OPERATION_COMMAND,
        method: invokeOperation({
          channels: () => pluginOperationChannels(held?.channels),
          check: () => {},
          relay: {
            resolve: (ask) => hostRef!.resolveRelay(ask),
            actingFor: (o) => hostRef!.actingFor(o),
            mint: (p, o) => hostRef!.mintRelayProof(p, o),
          },
        }),
      },
    },
  };
  const folded = foldHostOptions(base, [svcContrib, botContrib]);
  expect(folded.problems).toEqual([]);
  held = folded.options;
  const host = createHost(held);
  hostRef = host;
  for (const one of held.pluginConnects ?? []) one.host = host;

  const botConn = botPlugin.connect();
  await botConn.request('initialize', { clientId: 'bot', protocolVersions: ['0.9.0'] });

  // 1. Live per-call proof works and mints a downstream proof scoped to `services`.
  const liveProof = host.mintRelayProof('bot', 'user:ana');
  await botConn.request(OPERATION_COMMAND, {
    channel: 'x-ahpd-services://', operationId: 'systemd/reload', target: { id: 'web' },
    _meta: { [ACTS_FOR_META]: 'user:ana', [ACTS_FOR_PROOF_META]: liveProof },
  });
  expect(calls[0]!.caller?.actor).toBe('plugin:bot');
  expect(calls[0]!.caller?.proof).toBeDefined();
  expect(calls[0]!.caller?.proof).not.toBe(liveProof);

  // 2. Delegated authority (`dlg_...`) narrowed to `['service:deploy']`:
  //    - `systemd/reload` (`service:put`) is REFUSED even though Ana holds `service:put`!
  //    - `systemd/deploy` (`service:deploy`) SUCCEEDS, records `actor`, `subject`, `delegationId` on OperationCaller & ServedProcess,
  //      intersects `caller.can(...)`, and does NOT mint an un-narrowed per-call `proof`!
  const deployDel = await users.addDelegation!({
    owner: 'user:ana', plugin: 'bot', subject: 'bot:release', grants: ['service:deploy'],
  });
  expect(await outcome(botConn.request(OPERATION_COMMAND, {
    channel: 'x-ahpd-services://', operationId: 'systemd/reload', target: { id: 'web' },
    _meta: { [DELEGATION_META]: deployDel.id },
  }))).toMatchObject({ code: -32009 });

  const { process: procUri } = await botConn.request(OPERATION_COMMAND, {
    channel: 'x-ahpd-services://', operationId: 'systemd/deploy', target: { id: 'web' },
    _meta: { [DELEGATION_META]: deployDel.id },
  }) as { process: string };
  await hostSettle();

  const delCaller = calls.at(-1)!.caller!;
  expect(delCaller.owner).toBe('user:ana');
  expect(delCaller.actor).toBe('plugin:bot');
  expect(delCaller.subject).toBe('bot:release');
  expect(delCaller.delegationId).toBe(deployDel.id);
  expect(delCaller.proof).toBeUndefined();
  expect(delCaller.can?.('service:deploy')).toBe(true);
  expect(delCaller.can?.('service:put')).toBe(false);
  expect(Object.isFrozen(delCaller)).toBe(true);

  const processes = held.channels![PROCESSES_SCHEME] as ServedChannel;
  expect(await processes.channel.snapshot(procUri, undefined, 'c1')).toMatchObject({
    process: { uri: procUri, startedBy: 'user:ana', actor: 'plugin:bot', subject: 'bot:release', delegationId: deployDel.id },
  });

  // 3. Even a `root:` delegation is strictly capped to its explicit grants!
  const rootDel = await users.addDelegation!({
    owner: 'root:box-1', plugin: 'bot', subject: 'bot:ops', grants: ['service:put'],
  });
  await botConn.request(OPERATION_COMMAND, {
    channel: 'x-ahpd-services://', operationId: 'systemd/reload', target: { id: 'web' },
    _meta: { [DELEGATION_META]: rootDel.id },
  });
  expect(calls.at(-1)!.caller?.owner).toBe('root:box-1');
  expect(calls.at(-1)!.caller?.can?.('service:put')).toBe(true);
  expect(calls.at(-1)!.caller?.can?.('service:deploy')).toBe(false);
  expect(await outcome(botConn.request(OPERATION_COMMAND, {
    channel: 'x-ahpd-services://', operationId: 'systemd/deploy', target: { id: 'web' },
    _meta: { [DELEGATION_META]: rootDel.id },
  }))).toMatchObject({ code: -32009 });
});

it('requires verified proof or vault:read delegation for PluginHost.secret on user: and team: secrets when hasUsers is true', async () => {
  const dir = tempDir('ahpd-relay-vault-');
  const users = fileUsers({ path: join(dir, 'users.json') });
  await users.addTeam('eng');
  await users.addTeam('sales');
  await users.addRole('reader', ['vault:read', 'session:create']);
  await users.addRole('no-vault', ['session:create']);
  await users.add('ana', ['reader'], { memberships: ['eng'] });
  await users.add('bob', ['reader'], { memberships: ['sales'] });

  const relay = createRelayAuthority({
    users: {
      delegationOf: (id) => users.delegationOf!(id),
      delegations: (filter) => users.delegations!(filter),
    },
  });

  let reads = 0;
  const store: Vault = {
    get: async (name) => {
      reads += 1;
      return ({ 'host:shared': 'h', 'user:ana/key': 'a', 'team:eng/key': 't' })[name];
    },
    set: async () => {},
    delete: async () => false,
    list: async () => [],
  };

  const { host: plugin } = pluginHost('svc', context(dir, true), {
    vault: () => store,
    resolveRelay: (ask) => relay.resolve(ask),
    owners: async (owner) => {
      if (owner.startsWith('root:')) return { root: true };
      const p = owner.startsWith('user:') ? await users.principalOf!(owner.slice('user:'.length)) : undefined;
      return p === undefined ? undefined : { principal: p };
    },
  });

  // `host:` secret needs no proof.
  await expect(plugin.secret('host:shared')).resolves.toBe('h');

  // Unverified read is refused before touching the vault.
  reads = 0;
  await expect(plugin.secret('user:ana/key', { owner: 'user:ana' })).rejects.toThrow(/no relay proof or delegation/);
  expect(reads).toBe(0);

  // Per-call proof works for `user:ana/key` and `team:eng/key` (when Ana is in `eng`), refused for Bob (not in `eng`).
  const anaProof = relay.mint('svc', 'user:ana');
  const bobProof = relay.mint('svc', 'user:bob');
  await expect(plugin.secret('user:ana/key', { owner: 'user:ana', proof: anaProof })).resolves.toBe('a');
  await expect(plugin.secret('team:eng/key', { team: 'eng', owner: 'user:ana', proof: anaProof })).resolves.toBe('t');
  await expect(plugin.secret('team:eng/key', { team: 'eng', owner: 'user:bob', proof: bobProof })).rejects.toThrow(/is not a secret user:bob may read/);

  // A delegation with only `session:create` CANNOT read vault secrets!
  const sessionOnly = await users.addDelegation!({
    owner: 'user:ana', plugin: 'svc', subject: 'svc:worker', grants: ['session:create'],
  });
  await expect(plugin.secret('user:ana/key', { delegationId: sessionOnly.id })).rejects.toThrow(/does not grant vault:read/);

  // A delegation explicitly granting `vault:read` succeeds — and immediately fails if Ana loses `vault:read` or delegation is revoked!
  const vaultDel = await users.addDelegation!({
    owner: 'user:ana', plugin: 'svc', subject: 'svc:worker', grants: ['vault:read'], scope: 'eng',
  });
  await expect(plugin.secret('user:ana/key', { delegationId: vaultDel.id })).resolves.toBe('a');
  await expect(plugin.secret('team:eng/key', { team: 'eng', delegationId: vaultDel.id })).resolves.toBe('t');

  await users.add('ana', ['no-vault'], { memberships: ['eng'] });
  await expect(plugin.secret('user:ana/key', { delegationId: vaultDel.id })).rejects.toThrow(/is not a secret user:ana may read/);

  await users.add('ana', ['reader'], { memberships: ['eng'] });
  await users.removeDelegation!(vaultDel.id);
  await expect(plugin.secret('user:ana/key', { delegationId: vaultDel.id })).rejects.toThrow(/no active delegation/);
});
