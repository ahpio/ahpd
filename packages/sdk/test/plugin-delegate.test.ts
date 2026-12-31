import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { createRelayAuthority } from '../src/access/relay.js';
import { delegationMethods } from '../src/access/delegations.js';
import { fileUsers } from '../src/access/users.js';
import { createHost, ROOT } from '../src/host.js';
import { loggerOf } from '../src/log.js';
import { foldHostOptions, pluginHost } from '../src/plugins/plugins.js';
import { sdkVersion } from '../src/version.js';
import { echo } from '../../../examples/echo/agent.js';
import { clearFolder } from '../../../tools/holders.ts';
import type { ComputerPort, MachineSource } from '../src/types/computers.js';
import type { LoaderContext } from '../src/types/plugin.js';
import type { Peer } from '../src/types/rpc.js';
import type { Read, ResourceProvider } from '../src/types/resources.js';
import type { DelegableGrant, Principal, Users } from '../src/types/users.js';

/*
 * A plugin leaves a standing delegation behind only while the person it acts
 * for is present: the proof the host minted for this plugin and that person
 * on the call being answered. Every other way in is refused with a sentence,
 * and `x-ahpd/delegations/*` still refuse a plugin connection.
 */

const dirs: string[] = [];
const tempDir = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) clearFolder(dir);
});

const context = (dir: string, hasUsers = true): LoaderContext => ({
  path: dir, paths: [dir], version: sdkVersion(), hostName: 'box-1', configDir: dir, hasUsers, log: loggerOf(() => {}), say: () => {},
});

const refusal = (asked: Promise<unknown>): Promise<string> =>
  asked.then(() => 'not refused', (error: Error) => error.message);

/** A users directory and a relay authority over it, with a clock the test moves. */
const setup = async (hasUsers = true) => {
  const dir = tempDir('ahpd-delegate-');
  const users = fileUsers({ path: join(dir, 'users.json') });
  await users.addRole('relayed', ['session:create', 'vault:read']);
  await users.add('ana', ['relayed']);
  await users.add('bo', ['relayed']);
  let now = 1_000_000;
  const relay = createRelayAuthority({ users, now: () => now });
  const plugin = (name: string, over: Parameters<typeof pluginHost>[2] = {}) =>
    pluginHost(name, context(dir, hasUsers), { resolveRelay: (ask) => relay.resolve(ask), delegations: users, ...over }).host;
  return { dir, users, relay, plugin, tick: (ms: number) => { now += ms; } };
};

it('makes a delegation for the calling plugin with a live proof, and answers the same one again', async () => {
  const { users, relay, plugin } = await setup();
  const bot = plugin('bot');
  const proof = relay.mint('bot', 'user:ana');

  const made = await bot.delegate!({ owner: 'user:ana', proof, subject: 'bot:nightly', grants: ['session:create'] });
  expect(made).toMatchObject({ owner: 'user:ana', plugin: 'bot', subject: 'bot:nightly', grants: ['session:create'] });
  expect(made?.id).toMatch(/^dlg_/);

  // A second save is the same delegation, not a second one.
  const again = await bot.delegate!({ owner: 'user:ana', proof, subject: 'bot:nightly', grants: ['session:create'] });
  expect(again?.id).toBe(made?.id);
  expect(await users.delegations!({ plugin: 'bot' })).toHaveLength(1);

  // A grant the one held does not cover is a new delegation beside it.
  const wider = await bot.delegate!({ owner: 'user:ana', proof, subject: 'bot:nightly', grants: ['session:create', 'vault:read'] });
  expect(wider?.id).not.toBe(made?.id);
  expect(await users.delegations!({ plugin: 'bot' })).toHaveLength(2);

  // A delegation the person made by hand that covers the ask is answered too.
  const byHand = await users.addDelegation!({ owner: 'user:ana', plugin: 'bot', subject: 'bot:daily', grants: ['session:create', 'vault:read'] });
  const answered = await bot.delegate!({ owner: 'user:ana', proof, subject: 'bot:daily', grants: ['vault:read'] });
  expect(answered?.id).toBe(byHand.id);

  // The relay check now finds it by subject, with no proof.
  expect((await relay.resolve({ plugin: 'bot', owner: 'user:ana', subject: 'bot:nightly', grant: 'session:create' })).ok).toBe(true);
});

it('refuses a delegation with no proof, or a proof that is not for this plugin and this person now', async () => {
  const { users, relay, plugin, tick } = await setup();
  const bot = plugin('bot');
  const ask = { owner: 'user:ana' as const, subject: 'bot:nightly', grants: ['session:create' as DelegableGrant] };

  expect(await refusal(bot.delegate!({ ...ask, proof: undefined }))).toMatch(/holds no proof that user:ana is present/);
  expect(await refusal(bot.delegate!({ ...ask, proof: '' }))).toMatch(/holds no proof/);
  expect(await refusal(bot.delegate!({ ...ask, proof: 42 as unknown as string }))).toMatch(/holds no proof/);
  // Minted for another plugin, for another person, tampered with, or expired.
  expect(await refusal(bot.delegate!({ ...ask, proof: relay.mint('other', 'user:ana') }))).toMatch(/invalid or expired relay proof/);
  expect(await refusal(bot.delegate!({ ...ask, proof: relay.mint('bot', 'user:bo') }))).toMatch(/invalid or expired relay proof/);
  expect(await refusal(bot.delegate!({ ...ask, proof: `${relay.mint('bot', 'user:ana')!}x` }))).toMatch(/invalid or expired relay proof/);
  const stale = relay.mint('bot', 'user:ana');
  tick(60_001);
  expect(await refusal(bot.delegate!({ ...ask, proof: stale }))).toMatch(/invalid or expired relay proof/);
  // A proof from another host's authority is no proof here.
  expect(await refusal(bot.delegate!({ ...ask, proof: createRelayAuthority().mint('bot', 'user:ana') }))).toMatch(/invalid or expired relay proof/);
  // A delegation already there does not stand in for the person being here.
  await users.addDelegation!({ owner: 'user:ana', plugin: 'bot', subject: 'bot:nightly', grants: ['session:create'] });
  expect(await refusal(bot.delegate!({ ...ask, proof: undefined }))).toMatch(/holds no proof/);

  expect(await users.delegations!({ plugin: 'bot', subject: 'bot:other' })).toHaveLength(0);
});

it('refuses an owner who is not a person, a subject outside the plugin, and a grant outside the fixed list', async () => {
  const { relay, plugin, users } = await setup();
  const bot = plugin('bot');
  const proof = relay.mint('bot', 'user:ana');
  const ask = { owner: 'user:ana' as const, proof, subject: 'bot:nightly', grants: ['session:create' as DelegableGrant] };

  for (const owner of ['team:eng', 'user:', 'root:', 'ana', undefined]) {
    expect(await refusal(bot.delegate!({ ...ask, owner: owner as never }))).toMatch(/the owner must be a person, user:<id>, or the host's root/);
  }
  // Root, with a person's proof, is refused: only a root connection's presence makes one for root.
  expect(await refusal(bot.delegate!({ ...ask, owner: 'root:box-1' }))).toMatch(/invalid or expired presence proof/);
  for (const subject of ['computer:box', 'other:nightly', 'bot:', 'bot', 'botx:nightly', '', undefined]) {
    expect(await refusal(bot.delegate!({ ...ask, subject: subject as never }))).toMatch(/the subject must be one of its own, bot:<id>/);
  }
  expect(await refusal(bot.delegate!({ ...ask, grants: [] }))).toMatch(/needs at least one grant/);
  expect(await refusal(bot.delegate!({ ...ask, grants: undefined as never }))).toMatch(/needs at least one grant/);
  for (const grant of ['session:*', '*:*', 'user:write', 'vault:*', 'session:read', undefined, 7]) {
    expect(await refusal(bot.delegate!({ ...ask, grants: ['session:create', grant as never] })))
      .toMatch(/may delegate only session:create and vault:read/);
  }
  expect(await refusal(bot.delegate!(undefined as never))).toMatch(/the owner must be a person/);

  expect(await users.delegations!({})).toHaveLength(0);
});

/*
 * The host's root has no per-call proof, so no relay acts for it without a
 * standing delegation. A root connection's call to a plugin's method carries a
 * presence proof instead, which only `delegate` takes: it lets that save leave
 * the delegation behind, as a person's proof does, and relays nothing.
 */
it('makes a delegation for root with a root connection\'s presence proof, which relays nothing', async () => {
  const { users, relay, plugin, tick } = await setup();
  const bot = plugin('bot');
  expect(relay.mint('bot', 'root:box-1')).toBeUndefined();
  expect(relay.mintPresence('bot', 'user:ana')).toBeUndefined();
  const presence = relay.mintPresence('bot', 'root:box-1');
  expect(presence).toMatch(/^presence\./);

  const made = await bot.delegate!({ owner: 'root:box-1', proof: presence, subject: 'bot:ember', grants: ['session:create'] });
  expect(made).toMatchObject({ owner: 'root:box-1', plugin: 'bot', subject: 'bot:ember', grants: ['session:create'] });

  // No relay takes it: not as a proof, and not for a person.
  expect(await relay.resolve({ plugin: 'bot', owner: 'root:box-1', proof: presence })).toMatchObject({ ok: false });
  expect(await relay.resolve({ plugin: 'bot', owner: 'user:ana', proof: presence })).toMatchObject({ ok: false });
  // Nor a person's proof as presence, another plugin's presence, or one gone stale.
  expect(await relay.resolve({ plugin: 'bot', owner: 'root:box-1', proof: relay.mint('bot', 'user:ana'), presence: true })).toMatchObject({ ok: false });
  expect(await refusal(plugin('other').delegate!({ owner: 'root:box-1', proof: presence, subject: 'other:x', grants: ['session:create'] })))
    .toMatch(/invalid or expired presence proof/);
  tick(61_000);
  expect(await refusal(bot.delegate!({ owner: 'root:box-1', proof: presence, subject: 'bot:exo', grants: ['session:create'] })))
    .toMatch(/invalid or expired presence proof/);
  expect(await users.delegations!({ plugin: 'bot' })).toHaveLength(1);
});

it('refuses where the host cannot verify a proof or keep a delegation', async () => {
  const { dir, relay, users } = await setup();
  const proof = relay.mint('bot', 'user:ana');
  const ask = { owner: 'user:ana' as const, proof, subject: 'bot:nightly', grants: ['session:create' as DelegableGrant] };

  const unverifying = pluginHost('bot', context(dir), { delegations: users }).host;
  expect(await refusal(unverifying.delegate!(ask))).toMatch(/this host cannot verify relay proofs/);

  const storeless = pluginHost('bot', context(dir), { resolveRelay: (one) => relay.resolve(one) }).host;
  expect(await refusal(storeless.delegate!(ask))).toMatch(/does not store standing delegations/);
  expect(await refusal(storeless.undelegate!('bot:nightly'))).toMatch(/does not store standing delegations/);
});

it('makes and removes nothing on a host with no users', async () => {
  const { relay, plugin, users } = await setup(false);
  const bot = plugin('bot');
  await users.addDelegation!({ owner: 'user:ana', plugin: 'bot', subject: 'bot:nightly', grants: ['session:create'] });

  expect(await bot.delegate!({ owner: 'user:ana', proof: relay.mint('bot', 'user:ana'), subject: 'bot:new', grants: ['session:create'] })).toBeUndefined();
  // Not even a bad ask throws: nothing on this host reads a delegation.
  expect(await bot.delegate!({ owner: 'root:box-1', proof: undefined, subject: 'x', grants: [] })).toBeUndefined();
  expect(await bot.undelegate!('bot:nightly')).toBe(0);
  expect(await users.delegations!({ plugin: 'bot' })).toHaveLength(1);
});

it('removes only the calling plugin\'s delegations with that subject', async () => {
  const { relay, plugin, users } = await setup();
  const bot = plugin('bot');
  await bot.delegate!({ owner: 'user:ana', proof: relay.mint('bot', 'user:ana'), subject: 'bot:nightly', grants: ['session:create'] });
  await bot.delegate!({ owner: 'user:bo', proof: relay.mint('bot', 'user:bo'), subject: 'bot:nightly', grants: ['session:create'] });
  await bot.delegate!({ owner: 'user:ana', proof: relay.mint('bot', 'user:ana'), subject: 'bot:daily', grants: ['session:create'] });
  // Another plugin's delegation that happens to name the same subject.
  const others = await users.addDelegation!({ owner: 'user:ana', plugin: 'other', subject: 'bot:nightly', grants: ['session:create'] });

  expect(await plugin('other').undelegate!('bot:daily')).toBe(0);
  expect(await bot.undelegate!('bot:nightly')).toBe(2);
  expect(await bot.undelegate!('bot:nightly')).toBe(0);
  expect(await refusal(bot.undelegate!('' as string))).toMatch(/non-empty string/);

  const left = await users.delegations!({});
  expect(left.map((one) => `${one.plugin} ${one.subject}`).sort()).toEqual(['bot bot:daily', `other bot:nightly`]);
  expect(left.some((one) => one.id === others.id)).toBe(true);
});

it('still refuses a plugin connection on x-ahpd/delegations/*', async () => {
  const { users } = await setup();
  const methods = delegationMethods(users);
  const asPlugin: Principal = { id: 'ana', roles: [], plugin: 'bot', can: () => true };
  const params = { owner: 'user:ana', plugin: 'bot', subject: 'bot:nightly', grants: ['session:create'] };
  expect(await methods['x-ahpd/delegations/add']!.authorize!(params, asPlugin)).toBe(false);
  expect(await refusal(Promise.resolve().then(() => methods['x-ahpd/delegations/add']!.handle(params, asPlugin, 'bot', 'user:ana')))).toMatch(/A plugin may not manage standing delegations/);
});

/*
 * The proofs a plugin hands `delegate`: a write to its scheme and a machine
 * made for a session a person is creating each carry one minted in the
 * plugin's name for that person.
 */

const RECORD = { resource: 'ahpd://users', resource_name: 'ahpd users', authorization_servers: ['https://example.test/users'], required: false };
const ana: Principal = { id: 'ana', roles: [], can: () => true };
const directory = (): Users => ({
  resource: RECORD,
  verify: async (token) => (token === 'ana' ? ana : undefined),
  list: async () => [], grantsOfRoles: async () => [], grantsOfPerson: async () => undefined, add: async () => {},
  roles: async () => [], addRole: async () => {}, removeRole: async () => false, teams: async () => [], projects: async () => [],
  addTeam: async () => {}, addProject: async () => {}, removeTeam: async () => false, removeProject: async () => false,
  remove: async () => false, mint: async () => 'nonsense',
});
const peer = (): Peer => ({ send: () => {}, notify: () => {}, request: async () => ({}), answered: () => {}, close: () => {} });
const settle = async (times = 40): Promise<void> => {
  for (let i = 0; i < times; i++) await new Promise((r) => { setTimeout(r, 0); });
};

it('hands a plugin scheme\'s write and a session\'s machine a proof for the person', async () => {
  const DIR = '/tmp/ahpd-plugin-delegate';
  const proofs: (string | undefined)[] = [];
  const asked: MachineSource[] = [];
  const computer: ResourceProvider = {
    read: async (uri): Promise<Read> => ({ data: uri, encoding: 'utf-8' }),
    write: async (_uri, _content, _owner, _client, _reader, proof) => { proofs.push(proof); },
  };
  const computers: ComputerPort = { how: async () => undefined, create: async (source) => { asked.push(source); return 'box'; } };
  const host = createHost({
    path: DIR, agents: [echo({ path: DIR, pace: 0 })], users: directory(),
    computers, computersBy: 'computer',
    resourceProviders: { computer }, resourceProviderBy: { computer: 'computer' },
  });
  const client = host.accept(peer());
  await client.handle({ method: 'initialize', params: { clientId: 'probe', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
  await client.handle({ method: 'authenticate', params: { channel: ROOT, resource: RECORD.resource, token: 'ana' } });

  await client.handle({ method: 'resourceWrite', params: { channel: ROOT, uri: 'computer://box', data: '{}', encoding: 'utf-8' } });
  expect(proofs).toHaveLength(1);
  const verified = await host.resolveRelay({ plugin: 'computer', owner: 'user:ana', proof: proofs[0] });
  expect(verified).toMatchObject({ ok: true, relay: { mode: 'proof' } });
  expect((await host.resolveRelay({ plugin: 'bot', owner: 'user:ana', proof: proofs[0] })).ok).toBe(false);

  await client.handle({ method: 'createSession', params: { channel: 'ahp-session:/owned', provider: 'echo', config: { computer: 'disposable:box' } } });
  await settle();
  expect(asked[0]?.owner).toBe('user:ana');
  expect((await host.resolveRelay({ plugin: 'computer', owner: 'user:ana', proof: asked[0]?.proof })).ok).toBe(true);
});

it('hands no proof to a write to another plugin\'s scheme', async () => {
  const DIR = '/tmp/ahpd-plugin-delegate-other';
  const proofs: (string | undefined)[] = [];
  const notes: ResourceProvider = {
    read: async (uri): Promise<Read> => ({ data: uri, encoding: 'utf-8' }),
    write: async (_uri, _content, _owner, _client, _reader, proof) => { proofs.push(proof); },
  };
  const computers: ComputerPort = { how: async () => undefined, create: async () => 'box' };
  const host = createHost({
    path: DIR, agents: [echo({ path: DIR, pace: 0 })], users: directory(),
    computers, computersBy: 'computer',
    resourceProviders: { notes }, resourceProviderBy: { notes: 'notes' },
  });
  const client = host.accept(peer());
  await client.handle({ method: 'initialize', params: { clientId: 'probe', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
  await client.handle({ method: 'authenticate', params: { channel: ROOT, resource: RECORD.resource, token: 'ana' } });
  await client.handle({ method: 'resourceWrite', params: { channel: ROOT, uri: 'notes://one', data: '{}', encoding: 'utf-8' } });
  expect(proofs).toEqual([undefined]);
});

it('hands no proof to a scheme or machine the daemon serves, nor to a connection that is not a person', async () => {
  const DIR = '/tmp/ahpd-plugin-delegate-daemon';
  const proofs: (string | undefined)[] = [];
  const asked: MachineSource[] = [];
  const computer: ResourceProvider = {
    read: async (uri): Promise<Read> => ({ data: uri, encoding: 'utf-8' }),
    write: async (_uri, _content, _owner, _client, _reader, proof) => { proofs.push(proof); },
  };
  const computers: ComputerPort = { how: async () => undefined, create: async (source) => { asked.push(source); return 'box'; } };
  const host = createHost({ path: DIR, agents: [echo({ path: DIR, pace: 0 })], users: directory(), computers, resourceProviders: { computer } });
  const client = host.accept(peer());
  await client.handle({ method: 'initialize', params: { clientId: 'probe', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
  await client.handle({ method: 'authenticate', params: { channel: ROOT, resource: RECORD.resource, token: 'ana' } });
  await client.handle({ method: 'resourceWrite', params: { channel: ROOT, uri: 'computer://box', data: '{}', encoding: 'utf-8' } });
  await client.handle({ method: 'createSession', params: { channel: 'ahp-session:/owned', provider: 'echo', config: { computer: 'disposable:box' } } });
  await settle();
  expect(proofs).toEqual([undefined]);
  expect(asked[0]?.proof).toBeUndefined();
});

it('folds whose each scheme and the machine port are', () => {
  const dir = tempDir('ahpd-delegate-fold-');
  const { host, contribution } = pluginHost('computer', context(dir));
  const computer: ResourceProvider = { read: async (uri): Promise<Read> => ({ data: uri, encoding: 'utf-8' }) };
  host.registerResourceProvider('computer', computer);
  host.registerComputers({ how: async () => undefined });
  const { options } = foldHostOptions({ path: dir, agents: [], resourceProviders: { daemon: computer } }, [contribution]);
  expect(options.resourceProviderBy).toEqual({ computer: 'computer' });
  expect(options.computersBy).toBe('computer');
});

it('hands a root connection\'s call to a plugin\'s method a presence proof, and a person\'s call a relay proof', async () => {
  const DIR = '/tmp/ahpd-plugin-delegate-root';
  const proofs: [string | undefined, string | undefined][] = [];
  const host = createHost({
    path: DIR, hostName: 'box-1', agents: [echo({ path: DIR, pace: 0 })], users: directory(),
    methods: {
      'x-bot/save': {
        by: 'bot', name: 'x-bot/save',
        method: { grant: 'bot:put', handle: async (_params, _principal, _client, owner, proof) => { proofs.push([owner, proof]); return {}; } },
      },
    },
  });
  const root = host.accept(peer(), undefined, true);
  await root.handle({ method: 'initialize', params: { clientId: 'root', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
  await root.handle({ method: 'x-bot/save', params: {} });
  const person = host.accept(peer());
  await person.handle({ method: 'initialize', params: { clientId: 'probe', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
  await person.handle({ method: 'authenticate', params: { channel: ROOT, resource: RECORD.resource, token: 'ana' } });
  await person.handle({ method: 'x-bot/save', params: {} });

  expect(proofs.map(([owner, proof]) => [owner, proof?.split('.')[0]])).toEqual([['root:box-1', 'presence'], ['user:ana', 'relay']]);
  expect(await host.resolveRelay({ plugin: 'bot', owner: 'root:box-1', proof: proofs[0]![1], presence: true })).toMatchObject({ ok: true, relay: { mode: 'presence' } });
  expect((await host.resolveRelay({ plugin: 'bot', owner: 'root:box-1', proof: proofs[0]![1] })).ok).toBe(false);
});
