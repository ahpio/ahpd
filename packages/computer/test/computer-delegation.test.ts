import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it, vi } from 'vitest';
import { createRelayAuthority } from '../../sdk/src/access/relay.js';
import { fileUsers } from '../../sdk/src/access/users.js';
import { fileResources } from '../../sdk/src/resources/resources.js';
import { loadPlugins } from '../../server/src/plugins.js';
import { closeAll, keeping } from './support/closing.js';
import type { Agent } from '../../sdk/src/types/agent.js';
import type { HostOptions } from '../../sdk/src/types/host.js';
import type { MachineNeed } from '../../sdk/src/types/machine.js';
import type { Owner } from '../../sdk/src/types/usage.js';
import type { Users } from '../../sdk/src/types/users.js';
import type { Vault } from '../../sdk/src/types/vault.js';
import { PROCESS_CASE_MS } from '../../../tools/wait.ts';
import { clearFolder } from '../../../tools/holders.ts';

// Each scripted CLI call is a process of its own: see `PROCESS_CASE_MS`.
vi.setConfig({ testTimeout: PROCESS_CASE_MS });

/*
 * A machine reads its owner's `user:` secret at every command, long after the
 * person who made it has gone, through a standing delegation: `vault:read`
 * for `computer:<id>`, made by the plugin while the owner is present - making
 * or starting the machine - and removed with it. The `docker` is the scripted
 * fixture, and the users file and the relay are the host's own.
 */

const REPO = join(import.meta.dirname, '../../..');
const SOURCE = './packages/computer/src/index.ts';
const FIXTURE = fileURLToPath(new URL('./fixtures/docker.mjs', import.meta.url));

let loose: string | undefined;
afterEach(async () => {
  vi.useRealTimers();
  await closeAll();
  if (loose !== undefined) clearFolder(loose);
  loose = undefined;
});

const agent = (provider: string, needs: Record<string, MachineNeed>): Agent => ({
  provider, displayName: provider, schema: () => ({}), defaults: () => ({}), machine: () => needs,
  create: () => { throw new Error('not started in this test'); },
} as unknown as Agent);

const KEY: Record<string, MachineNeed> = { anthropicKey: { name: 'ANTHROPIC_API_KEY', default: 'from-the-agent' } };

const holding = (values: Record<string, string>): Vault => ({
  get: async (name) => values[name], set: async () => {}, delete: async () => false, list: async () => Object.keys(values),
});

/** A users file with Ada and Bo, who may make machines and read their own secrets. */
const people = async (dir: string): Promise<Users> => {
  const users = fileUsers({ path: join(dir, 'users.json') });
  await users.addRole('maker', ['computer:*', 'session:create', 'vault:read']);
  await users.add('ada', ['maker']);
  await users.add('bo', ['maker']);
  return users;
};

/**
 * The computer plugin loaded as the daemon loads it on a host with people: a
 * relay authority of its own, which a restart makes anew, so a proof from
 * before is no proof after.
 */
const load = async (dir: string, users: Users, needs: Record<string, unknown>) => {
  const relay = createRelayAuthority({ users });
  const lines: string[] = [];
  const base: HostOptions = { path: dir, agents: [agent('claude', KEY)], resources: fileResources(), users, vault: holding({ 'user:ada/token': 'ada-token', 'host:shared': 'shared-token' }) };
  const { options, problems } = await loadPlugins(
    [{
      name: SOURCE,
      options: {
        command: process.execPath, args: [FIXTURE], env: { DOCKER_FAKE_STATE: join(dir, 'docker.json') }, sessionSetting: false, tools: true,
        profiles: {
          claude: { agents: ['claude'], needs },
          session: { agents: ['claude'], disposable: true, needs },
        },
      },
    }],
    { base, configDir: join(dir, 'config'), cwd: REPO, log: (line) => { lines.push(line); }, resolveRelay: (ask) => relay.resolve(ask),
      // Whom an owner acts for, the host's `actingFor` over the same file.
      owners: async (owner) => {
        const person = typeof owner === 'string' && owner.startsWith('user:') ? await users.principalOf?.(owner.slice('user:'.length)) : undefined;
        return person === undefined ? undefined : { principal: person };
      } },
  );
  expect(problems).toEqual([]);
  keeping(options);
  const provider = options.resourceProviders?.computer as {
    write(uri: string, content: { data: string; encoding: string }, owner?: Owner, client?: string, reader?: unknown, proof?: string): Promise<void>;
    delete(uri: string, recursive?: boolean, owner?: Owner): Promise<void>;
  };
  const method = (named: string) => options.methods?.[named]?.method;
  const proof = (owner: Owner) => relay.mint('computer', owner);
  const reached = async (id: string) => (await options.computers?.how(id, { command: 'true' }))?.env ?? {};
  return { options, provider, method, proof, reached, lines };
};

const setup = async (needs: Record<string, unknown> = { anthropicKey: { $secret: 'user:ada/token' } }) => {
  loose = mkdtempSync(join(tmpdir(), 'ahpd-computer-delegation-'));
  const users = await people(loose);
  return { dir: loose, users, load: () => load(loose!, users, needs) };
};

const mine = async (users: Users) => (await users.delegations!({ plugin: 'computer' }))
  .map((one) => ({ owner: one.owner, subject: one.subject, grants: one.grants }));

it('makes the delegation with the machine, reads the secret after a restart through it, and removes it with the machine', async () => {
  const { users, load: again } = await setup();
  const first = await again();

  await first.provider.write('computer://ada', { data: JSON.stringify({ profile: 'claude' }), encoding: 'utf-8' }, 'user:ada', undefined, undefined, first.proof('user:ada'));
  expect(await mine(users)).toEqual([{ owner: 'user:ada', subject: 'computer:ada', grants: ['vault:read'] }]);
  expect((await first.reached('ada')).ANTHROPIC_API_KEY).toBe('ada-token');

  // A restart: nothing held in memory, and the proof from before is no proof
  // now. The delegation is what reads the secret.
  const restarted = await again();
  expect((await restarted.reached('ada')).ANTHROPIC_API_KEY).toBe('ada-token');

  await restarted.provider.delete('computer://ada', false, 'user:ada');
  expect(await mine(users)).toEqual([]);
});

it('refuses a read after a restart where the machine has no delegation, and a start by its owner makes one', async () => {
  const { users, load: again } = await setup();
  const first = await again();
  await first.provider.write('computer://ada', { data: JSON.stringify({ profile: 'claude' }), encoding: 'utf-8' }, 'user:ada', undefined, undefined, first.proof('user:ada'));
  // A machine made before there were delegations.
  for (const one of await users.delegations!({ plugin: 'computer' })) await users.removeDelegation!(one.id);

  const restarted = await again();
  const refused = await restarted.options.computers?.how('ada', { command: 'true' }).catch((error: unknown) => error);
  expect((refused as Error).message).toMatch(/machine need anthropicKey names user:ada\/token: .*no active delegation for user:ada \(subject computer:ada, grant vault:read\)/);

  // Bo starting Ada's machine makes nothing: his proof is his.
  await restarted.method('x-ahpd/computers/start')!.handle({ name: 'ada' }, undefined, 'bo', 'user:bo', restarted.proof('user:bo'));
  expect(await mine(users)).toEqual([]);

  // Ada starting it, through the method, the state write or the tool, makes it once.
  await restarted.method('x-ahpd/computers/start')!.handle({ name: 'ada' }, undefined, 'ada', 'user:ada', restarted.proof('user:ada'));
  await restarted.provider.write('computer://ada/state', { data: 'restarted', encoding: 'utf-8' }, 'user:ada', undefined, undefined, restarted.proof('user:ada'));
  const tool = (restarted.options.tools ?? []).find((one) => one.definition.name === 'start_computer');
  await tool?.run({ name: 'ada' }, {
    person: () => 'user:ada', may: () => true, refusal: () => 'no', proof: restarted.proof('user:ada'),
  } as never);
  expect(await mine(users)).toEqual([{ owner: 'user:ada', subject: 'computer:ada', grants: ['vault:read'] }]);
  expect((await restarted.reached('ada')).ANTHROPIC_API_KEY).toBe('ada-token');

  // Removed through the method, it goes.
  await restarted.method('x-ahpd/computers/remove')!.handle({ name: 'ada' }, undefined, 'ada', 'user:ada');
  expect(await mine(users)).toEqual([]);
});

it('makes the delegation through the create method and tool, and none for a machine that reads only host secrets', async () => {
  const { users, load: again } = await setup();
  const one = await again();

  await one.method('x-ahpd/computers/create')!.handle({ name: 'bymethod', manifest: { profile: 'claude' } }, undefined, 'ada', 'user:ada', one.proof('user:ada'));
  const tool = (one.options.tools ?? []).find((each) => each.definition.name === 'create_computer');
  await tool?.run({ name: 'bytool', manifest: { profile: 'claude' } }, {
    person: () => 'user:ada', may: () => true, refusal: () => 'no', proof: one.proof('user:ada'),
  } as never);
  expect((await mine(users)).map((each) => each.subject).sort()).toEqual(['computer:bymethod', 'computer:bytool']);

  const shared = await setup({ anthropicKey: { $secret: 'host:shared' } });
  const other = await shared.load();
  await other.provider.write('computer://hosty', { data: JSON.stringify({ profile: 'claude' }), encoding: 'utf-8' }, 'user:ada', undefined, undefined, other.proof('user:ada'));
  expect((await other.reached('hosty')).ANTHROPIC_API_KEY).toBe('shared-token');
  expect(await mine(shared.users)).toEqual([]);
});

it('makes the delegation for a machine made for a session its owner is creating, and none for one nobody is present for', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const { users, load: again } = await setup();
  const one = await again();
  const create = one.options.computers?.create as NonNullable<NonNullable<HostOptions['computers']>['create']>;

  const id = await create({ source: 'disposable:session', session: 'ahp-session:/one', provider: 'claude', owner: 'user:ada', proof: one.proof('user:ada')! });
  expect(await mine(users)).toEqual([{ owner: 'user:ada', subject: `computer:${String(id)}`, grants: ['vault:read'] }]);

  // An automation's session: no proof, so its user: secret cannot be read and nothing is made.
  const refused = await create({ source: 'disposable:session', session: 'ahp-session:/two', provider: 'claude', owner: 'user:ada' }).catch((error: unknown) => error);
  expect((refused as Error).message).toContain('machine need anthropicKey names user:ada/token');
  expect(await mine(users)).toHaveLength(1);
});
