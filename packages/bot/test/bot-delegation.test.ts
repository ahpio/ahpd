import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { parseYaml, stringifyYaml } from '@cofold/yaml';
import { loggerOf } from '@ahpd/sdk';
import { createHost, ROOT } from '../../sdk/src/host.js';
import { fileUsers } from '../../sdk/src/access/users.js';
import { foldHostOptions, pluginHost } from '../../sdk/src/plugins/plugins.js';
import { memoryRecords } from '../../sdk/src/resources/records.js';
import { fileResources } from '../../sdk/src/resources/resources.js';
import { memorySessions } from '../../sdk/src/sessions/sessions.js';
import { sdkVersion } from '../../sdk/src/version.js';
import { holds } from '../../sdk/src/access/users.js';
import { fileRecords } from '../../server/src/records.js';
import { echo } from '../../../examples/echo/agent.js';
import { apply } from '../src/plugin.js';
import { botCreate } from '../src/bottools.js';
import { botProvider } from '../src/provider.js';
import { botStore } from '../src/store.js';
import { privateRows, privatesOf } from '../src/names.js';
import { privateSessions } from '../src/private.js';
import { CONTRACTS } from './manifest.js';
import { clearFolder } from '../../../tools/holders.ts';
import type { BotRecord } from '../src/record.js';
import type { Host, ToolCall } from '../../sdk/src/types/host.js';
import type { LoaderContext } from '../../sdk/src/types/plugin.js';
import type { Peer } from '../../sdk/src/types/rpc.js';
import type { Owner } from '../../sdk/src/types/usage.js';

/*
 * A bot wakes as its owner through a standing delegation, `session:create`
 * for `bot:<slug>`, which the plugin makes while the owner is present: when
 * they save the bot, or when a bot tool runs in their own talk. Deleting the
 * bot removes it, and a wake with none says to save the bot once.
 */

const loose: string[] = [];
afterEach(() => {
  for (const dir of loose.splice(0)) clearFolder(dir);
});

const peer = (): Peer => ({ send: () => {}, notify: () => {}, request: async () => ({}), answered: () => {}, close: () => {} });

/** A host with a users file and the bot plugin, soft and admin signed in. */
async function hosted() {
  const root = mkdtempSync(join(tmpdir(), 'ahpd-bot-delegation-'));
  loose.push(root);
  const users = fileUsers({ path: join(root, 'users.json') });
  await users.addRole('maker', ['bot:*', 'session:*', 'chat:*']);
  await users.add('soft', ['maker']);
  await users.add('admin', ['admin']);
  const tokens = { soft: await users.mint('soft'), admin: await users.mint('admin') };
  const context: LoaderContext = {
    path: root, paths: [root], version: sdkVersion(), hostName: 'test', configDir: join(root, 'config'), hasUsers: true,
    log: loggerOf(() => {}), say: () => {}, parseYaml, stringifyYaml,
  };
  const sessions = memorySessions();
  const records = fileRecords(context.configDir);
  const problems: string[] = [];
  let built: Host | undefined;
  const { host: plugin, contribution } = pluginHost('bot', context, {
    contracts: CONTRACTS, sessions: () => sessions, records: () => records, alert: (alert) => { problems.push(alert.text); }, grants: [],
    resolveRelay: (ask) => built!.resolveRelay(ask), delegations: users,
  });
  apply(plugin, { root: join(root, 'bots') });
  const { options } = foldHostOptions({
    path: root,
    agents: [{ ...echo({ path: root, pace: 0 }), provider: 'base', displayName: 'Base' }],
    resources: fileResources(),
    sessions,
    records,
    users,
  }, [contribution]);
  const host = createHost(options);
  built = host;
  contribution.connects.host = host;

  const signedIn = async (who: 'soft' | 'admin') => {
    const client = host.accept(peer());
    await client.handle({ method: 'initialize', params: { clientId: who, protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
    await client.handle({ method: 'authenticate', params: { channel: ROOT, resource: users.resource['resource'], token: tokens[who] } });
    return client;
  };
  const soft = await signedIn('soft');

  // The plugin's own private sessions, over a connection of its own, as the plugin wires them.
  const conn = plugin.connect();
  await conn.request('initialize', { clientId: 'delegation-test', protocolVersions: ['0.9.0'] });
  const said: string[] = [];
  const privates = privateSessions({
    rows: privateRows((one) => plugin.records(privatesOf(one))),
    exists: async (uri) => await plugin.sessionOwner(uri) !== undefined,
    create: async (uri, one, owner) => {
      await conn.request('createSession', { channel: uri, provider: 'bot-chat', config: { bot: one }, _meta: { 'ahpd.actsFor': owner, 'ahpd.participant': `bot:${one}` } });
    },
    front: async () => undefined,
    send: async () => undefined,
    problem: (line) => { said.push(line); },
  });
  const ello = (): BotRecord => ({ id: 'ello', name: 'Ello', owner: 'user:soft', workspace: join(root, 'bots', 'ello'), createdAt: '', updatedAt: '' } as unknown as BotRecord);
  return { host, users, soft, signedIn, privates, said, problems, ello };
}

it('makes the bot\'s delegation when its owner saves it, keeps one on a second save, and removes it with the bot', async () => {
  const one = await hosted();

  await one.soft.handle({ method: 'x-ahpd/bots/put', params: { id: 'ello', record: { name: 'Ello', provider: 'base' }, createOnly: true } });
  const made = await one.users.delegations!({ plugin: 'bot' });
  expect(made).toEqual([expect.objectContaining({ owner: 'user:soft', plugin: 'bot', subject: 'bot:ello', grants: ['session:create'] })]);

  await one.soft.handle({ method: 'x-ahpd/bots/put', params: { id: 'ello', record: { name: 'Ello again', provider: 'base' } } });
  expect((await one.users.delegations!({ plugin: 'bot' })).map((each) => each.id)).toEqual([made[0]!.id]);

  // Delegated, the private session is made with no proof at all.
  await one.privates.session(one.ello());
  expect(one.said).toEqual([]);

  await one.soft.handle({ method: 'x-ahpd/bots/remove', params: { id: 'ello' } });
  expect(await one.users.delegations!({ plugin: 'bot' })).toEqual([]);
  expect(one.problems).toEqual([]);
});

/*
 * The host's root gets no per-call proof, so a root-owned bot had no
 * delegation until one was added by hand, and its first talk was refused. A
 * root connection's save carries a presence proof, which makes it.
 */
it('makes the delegation of a root-owned bot when a root connection saves it', async () => {
  const one = await hosted();
  const root = one.host.accept(peer(), undefined, true);
  await root.handle({ method: 'initialize', params: { clientId: 'root', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });

  await root.handle({ method: 'x-ahpd/bots/put', params: { id: 'rooty', record: { name: 'Rooty', provider: 'base' }, createOnly: true } });
  const made = await one.users.delegations!({ plugin: 'bot' });
  expect(made).toEqual([expect.objectContaining({ plugin: 'bot', subject: 'bot:rooty', grants: ['session:create'] })]);
  expect(made[0]!.owner).toMatch(/^root:/);
  expect(one.problems).toEqual([]);

  // A second save keeps the one it made.
  await root.handle({ method: 'x-ahpd/bots/put', params: { id: 'rooty', record: { name: 'Rooty again', provider: 'base' } } });
  expect((await one.users.delegations!({ plugin: 'bot' })).map((each) => each.id)).toEqual([made[0]!.id]);
});

it('makes no delegation for the owner when somebody else saves their bot', async () => {
  const one = await hosted();
  await one.soft.handle({ method: 'x-ahpd/bots/put', params: { id: 'ello', record: { name: 'Ello', provider: 'base' }, createOnly: true } });
  for (const each of await one.users.delegations!({ plugin: 'bot' })) await one.users.removeDelegation!(each.id);

  const admin = await one.signedIn('admin');
  await admin.handle({ method: 'x-ahpd/bots/put', params: { id: 'ello', record: { name: 'Ello by admin', provider: 'base' } } });

  // The admin's proof is the admin's: nothing is made for soft, and nothing is said.
  expect(await one.users.delegations!({ plugin: 'bot' })).toEqual([]);
  expect(one.problems).toEqual([]);
});

it('says to save the bot once where a wake finds no delegation', async () => {
  const one = await hosted();
  await one.soft.handle({ method: 'x-ahpd/bots/put', params: { id: 'ello', record: { name: 'Ello', provider: 'base' }, createOnly: true } });
  // A bot made before there were delegations: none for it.
  for (const each of await one.users.delegations!({ plugin: 'bot' })) await one.users.removeDelegation!(each.id);

  expect(await one.privates.session(one.ello())).toBeUndefined();
  expect(one.said).toEqual([expect.stringMatching(/^ello has no private session, so its wake was dropped: .*no active delegation.*; user:soft should save ello once so it can wake on its own$/)]);

  // Saved once, it wakes.
  one.said.length = 0;
  await one.soft.handle({ method: 'x-ahpd/bots/put', params: { id: 'ello', record: { name: 'Ello', provider: 'base' } } });
  expect(await one.privates.session(one.ello())).toMatch(/^ahp-session:\//);
  expect(one.said).toEqual([]);
});

it('says no save hint for a refusal that is not about a delegation', async () => {
  const said: string[] = [];
  const privates = privateSessions({
    rows: privateRows(() => collection),
    exists: async () => false,
    create: async () => { throw new Error('This session cannot be made: team:ops is not in this host\'s users file.'); },
    front: async () => undefined,
    send: async () => undefined,
    problem: (line) => { said.push(line); },
  });
  const collection = await memoryRecords().collection('private');
  await privates.session({ id: 'ello', owner: 'team:ops' } as unknown as BotRecord);
  expect(said).toEqual([expect.not.stringMatching(/should save/)]);
});

/*
 * A bot tool call in the owner's own talk carries a proof for them, and makes
 * the calling bot's delegation and the one of a bot it makes.
 */

it('delegates for the calling bot and the bot it makes on a tool call in the owner\'s talk, and not in anybody else\'s', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ahpd-bot-delegation-tools-'));
  loose.push(root);
  const yaml = { parseYaml, stringifyYaml };
  const agents = async (bot: BotRecord): Promise<string> => `# ${bot.name}\n`;
  const records = memoryRecords();
  const store = botStore(await records.collection('bots'), await records.collection('bots-gone'), () => {}, { yaml, agents });
  const delegated: { bot: string; writer: Owner | undefined; proof: string }[] = [];
  const provider = botProvider({
    root: join(root, 'bots'), botsDir: join(root, 'config', 'bots'), store, hostName: 'test', templates: { text: async () => undefined }, yaml, agents,
    delegate: async (bot, writer, proof) => { delegated.push({ bot: bot.id, writer, proof }); },
  });
  await provider.write('bot://ello', { data: JSON.stringify({ name: 'Ello', owner: 'user:luiz', tools: ['bot_create'] }), encoding: 'utf-8' });
  const talks: Record<string, Owner> = { 'luiz-ello': 'user:luiz', 'maria-ello': 'user:maria' };
  const create = botCreate({
    store,
    provider,
    botOf: async () => 'ello',
    sessionOwner: async (uri) => talks[uri],
    ownerGrants: async (owner) => ({ id: owner.slice('user:'.length), roles: [], memberships: [], can: (grant) => holds(new Set(['bot:put', 'session:create']), grant) }),
    hasUsers: true,
    delegate: async (bot, writer, proof) => { delegated.push({ bot: bot.id, writer, proof: `tool ${proof}` }); },
  });
  const called = (session: string, proof?: string): ToolCall => ({ session, chat: `${session}/back`, ...(proof === undefined ? {} : { proof }) } as unknown as ToolCall);

  expect(await create.run({ slug: 'pip', name: 'Pip' }, called('luiz-ello', 'p-luiz'))).toBe('Made bot://pip, owned by user:luiz.');
  expect(delegated).toEqual([
    { bot: 'ello', writer: 'user:luiz', proof: 'tool p-luiz' },
    { bot: 'pip', writer: 'user:luiz', proof: 'p-luiz' },
  ]);

  // Maria's talk with Luiz's bot: her proof is hers, so nothing is delegated for Luiz.
  delegated.length = 0;
  await create.run({ slug: 'pop', name: 'Pop' }, called('maria-ello', 'p-maria'));
  expect(delegated).toEqual([]);
  // A call with no proof delegates nothing.
  await create.run({ slug: 'pup', name: 'Pup' }, called('luiz-ello'));
  expect(delegated).toEqual([]);
});
