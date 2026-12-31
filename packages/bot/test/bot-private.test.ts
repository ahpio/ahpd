import { WAIT_MS } from '../../../tools/wait.ts';
import { loggerOf } from '@ahpd/sdk';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { parseYaml, stringifyYaml } from '@cofold/yaml';
import { createHost, ROOT } from '../../sdk/src/host.js';
import { idOf } from '../../sdk/src/sessions/catalog.js';
import { foldHostOptions, pluginHost } from '../../sdk/src/plugins/plugins.js';
import { memoryRecords } from '../../sdk/src/resources/records.js';
import { memoryAutomations } from '../../sdk/src/automations/automations.js';
import { AUTOMATIONS } from '../../sdk/src/host/channels.js';
import { fileRecords } from '../../server/src/records.js';
import { fileResources } from '../../sdk/src/resources/resources.js';
import { memorySessions } from '../../sdk/src/sessions/sessions.js';
import { sdkVersion } from '../../sdk/src/version.js';
import { holds } from '../../sdk/src/access/users.js';
import { echo } from '../../../examples/echo/agent.js';
import { apply, dispatcher, holders } from '../src/plugin.js';
import { currentBacks, currentBacksOf, privateRows, privatesOf } from '../src/names.js';
import { privateSessions } from '../src/private.js';
import type { PrivateSeams } from '../src/private.js';
import type { BotRecord } from '../src/record.js';
import type { Bag } from '../../sdk/src/types/common.js';
import type { LoaderContext } from '../../sdk/src/types/plugin.js';
import type { Peer } from '../../sdk/src/types/rpc.js';
import type { Owner } from '../../sdk/src/types/usage.js';
import type { Grant, Users } from '../../sdk/src/types/users.js';
import { CONTRACTS } from './manifest.js';
import { clearFolder } from '../../../tools/holders.ts';

/*
 * Each bot's private session.
 *
 * A bot has one session where no person talks, and every wake with no person
 * behind it goes there. The plugin makes it on its own connection at the
 * bot's first wake, keeps it in a row, and makes it again where the host no
 * longer holds it. It acts for the bot's owner, so its turns are checked as
 * that owner; a bot whose owner the host cannot answer for gets none.
 */

let loose: string[] = [];
beforeEach(() => { loose = []; });
afterEach(() => {
  for (const dir of loose) clearFolder(dir);
  loose = [];
});

/** A bot as the store holds one, owned by soft. */
const bot = (more: Partial<BotRecord> = {}): BotRecord => ({
  id: 'ello', name: 'Ello', owner: 'user:soft', workspace: '/bots/ello', createdAt: '', updatedAt: '', ...more,
} as BotRecord);

/** Private sessions over seams a case drives: the host's sessions and the actions sent, kept. */
async function faked() {
  const rows = privateRows(() => collection);
  const collection = await memoryRecords().collection('private');
  /** The sessions the host holds, by URI, with whom each acts for. */
  const held = new Map<string, Owner>();
  const made: string[] = [];
  const sent: { chat: string; action: Bag }[] = [];
  const problems: string[] = [];
  let refusal: string | undefined;
  let go: (() => void) | undefined;
  let waiting: Promise<void> | undefined;
  /** The title each Front holds, by chat URI. */
  const titles = new Map<string, string>();
  /** Whether each session was known as private while the host made it, as the agent asks when it titles the Front. */
  const knownWhileMade: boolean[] = [];
  /** Each session the host was asked to make, made or refused. */
  const asked: string[] = [];
  let privates: ReturnType<typeof privateSessions> | undefined;
  const seams: PrivateSeams = {
    rows,
    exists: async (uri) => held.has(uri),
    create: async (uri, _bot, owner) => {
      asked.push(uri);
      knownWhileMade.push(privates?.is(uri) === true);
      if (waiting !== undefined) await waiting;
      if (refusal !== undefined) throw new Error(refusal);
      made.push(uri);
      held.set(uri, owner);
    },
    front: async (uri) => `${uri}#front`,
    send: async (chat, action) => { sent.push({ chat, action }); return undefined; },
    title: async (front) => titles.get(front),
    problem: (line) => { problems.push(line); },
  };
  privates = privateSessions(seams);
  return {
    privates, rows, held, made, sent, problems, titles, knownWhileMade, asked,
    refuse: (line: string) => { refusal = line; },
    hold: () => { waiting = new Promise<void>((resolve) => { go = resolve; }); },
    release: () => { go?.(); },
  };
}

/*
 * The agent titles a session's Front while the host makes it, asking whether
 * it is a private session. One made for a talk between bots is not woken, so
 * nothing renamed it after: it must be known already while it is made.
 */
it('knows a private session while the host makes it, and forgets one the host refused', async () => {
  const one = await faked();
  const session = await one.privates.session(bot());
  expect(one.knownWhileMade).toEqual([true]);
  expect(one.privates.is(session!)).toBe(true);

  const other = await faked();
  other.refuse('no delegation');
  expect(await other.privates.session(bot())).toBeUndefined();
  expect(other.knownWhileMade).toEqual([true]);
  expect(other.privates.is(other.asked[0]!)).toBe(false);
});

it('makes the private session at the first wake, and the second wake uses it', async () => {
  const one = await faked();

  expect(await one.privates.wake(bot(), 'first')).toBe(true);
  expect(await one.privates.wake(bot(), 'second')).toBe(true);

  expect(one.made).toHaveLength(1);
  const session = one.made[0]!;
  expect(one.held.get(session)).toBe('user:soft');
  expect(await one.rows.get('ello')).toBe(session);
  expect(one.privates.is(session)).toBe(true);
  // Each wake is a queued message in its Front, which wakes the Back.
  expect(one.sent.map((each) => [each.chat, each.action['kind'], (each.action['message'] as Bag)['text']])).toEqual([
    [`${session}#front`, 'queued', 'first'],
    [`${session}#front`, 'queued', 'second'],
  ]);
});

it('names a Front that has the bot\'s name alone with the private title, once, and leaves another name', async () => {
  const one = await faked();
  await one.privates.wake(bot(), 'first');
  const front = `${one.made[0]!}#front`;
  one.sent.length = 0;

  // A session made before the private title: the host kept "Ello" as the Front's title.
  one.titles.set(front, 'Ello');
  await one.privates.wake(bot(), 'second');
  expect(one.sent.map((each) => each.action['type'])).toEqual(['session/titleChanged', 'chat/pendingMessageSet']);
  expect(one.sent[0]).toEqual({ chat: front, action: { type: 'session/titleChanged', title: 'Ello · private' } });

  // Renamed, or named by a person: the wake sends only the message.
  for (const title of ['Ello · private', 'Ello inbox']) {
    one.sent.length = 0;
    one.titles.set(front, title);
    await one.privates.wake(bot(), 'again');
    expect(one.sent.map((each) => each.action['type'])).toEqual(['chat/pendingMessageSet']);
  }
  expect(one.problems).toEqual([]);
});

it('forwards attachments on a private wake into the Front queued message', async () => {
  const one = await faked();
  const sample = [{ type: 'embeddedResource', label: 'photo.jpg', contentType: 'image/jpeg', data: 'AQID' }] as unknown as import('@ahpd/sdk').MessageAttachment[];

  expect(await one.privates.wake(bot(), 'with picture', sample)).toBe(true);
  expect((one.sent[0]!.action['message'] as Bag)['attachments']).toEqual(sample);
});

it('makes one session for two wakes together', async () => {
  const one = await faked();
  one.hold();

  const both = Promise.all([one.privates.wake(bot(), 'a'), one.privates.wake(bot(), 'b')]);
  one.release();

  expect(await both).toEqual([true, true]);
  expect(one.made).toHaveLength(1);
  expect(one.sent).toHaveLength(2);
});

it('makes the session again where the host no longer holds it', async () => {
  const one = await faked();
  await one.privates.wake(bot(), 'first');
  const lost = one.made[0]!;

  one.held.delete(lost);
  await one.privates.wake(bot(), 'again');

  expect(one.made).toHaveLength(2);
  expect(one.made[1]).not.toBe(lost);
  expect(await one.rows.get('ello')).toBe(one.made[1]);
});

it('reads the row a restart left, and uses the session the host still holds', async () => {
  const one = await faked();
  await one.rows.put('ello', 'ahp-session:/left');
  one.held.set('ahp-session:/left', 'user:soft');

  await one.privates.load(['ello']);
  expect(one.privates.is('ahp-session:/left')).toBe(true);
  await one.privates.wake(bot(), 'hello');

  expect(one.made).toEqual([]);
  expect(one.sent[0]?.chat).toBe('ahp-session:/left#front');
});

it('makes no session where the host refuses the owner, and writes a problem line', async () => {
  const one = await faked();
  one.refuse('This session cannot be made: team:ops is not in this host\'s users file, so no session acts for them.');

  expect(await one.privates.wake(bot({ owner: 'team:ops' }), 'hello')).toBe(false);

  expect(one.made).toEqual([]);
  expect(one.sent).toEqual([]);
  expect(await one.rows.get('ello')).toBeUndefined();
  expect(one.problems).toEqual([expect.stringMatching(/^ello has no private session, so its wake was dropped: .*team:ops/)]);
});

it('forgets a removed bot', async () => {
  const one = await faked();
  await one.privates.wake(bot(), 'first');
  const session = one.made[0]!;

  one.privates.forget('ello');

  expect(one.privates.is(session)).toBe(false);
});

/*
 * On a host with users, through the bot plugin and the host's own sessions.
 */

const RECORD = { resource: 'ahpd://users', resource_name: 'ahpd users', authorization_servers: ['https://example.test'], required: false };

const PEOPLE: Record<string, Grant[]> = { soft: ['bot:*', 'session:*', 'chat:*', 'automation:*'] };

const directory = (): Users => ({
  resource: RECORD,
  verify: async (token) => (PEOPLE[token] === undefined ? undefined : { id: token, roles: ['r'], can: (one) => holds(new Set<string>(PEOPLE[token]), one) }),
  principalOf: async (id) => (PEOPLE[id] === undefined ? undefined : { id, roles: ['r'], can: (one) => holds(new Set<string>(PEOPLE[id]), one) }),
  delegations: async (filter) => (filter?.plugin === 'bot' && filter.owner?.startsWith('user:') && filter.subject !== undefined
    ? [{ id: 'dlg_bot', owner: filter.owner, plugin: 'bot', subject: filter.subject, grants: ['session:create'], created: 0 }]
    : []),
  list: async () => [], grantsOfRoles: async () => [], grantsOfPerson: async () => undefined, add: async () => {},
  roles: async () => [], addRole: async () => {}, removeRole: async () => false, teams: async () => [], projects: async () => [],
  addTeam: async () => {}, addProject: async () => {}, removeTeam: async () => false, removeProject: async () => false,
  remove: async () => false, mint: async () => '',
});

const peer = (): Peer => ({ send: () => {}, notify: () => {}, request: async () => ({}), answered: () => {}, close: () => {} });

/** Wait by the clock until `check` holds. */
const until = async (check: () => Promise<boolean>): Promise<void> => {
  const end = Date.now() + WAIT_MS;
  while (!await check()) {
    if (Date.now() > end) throw new Error('still waiting');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

/** A host with users and the bot plugin, soft signed in with a bot Ello on `base`, and private sessions over the plugin's connection. */
async function hosted(pace = 0) {
  const root = mkdtempSync(join(tmpdir(), 'ahpd-bot-private-'));
  loose.push(root);
  const context: LoaderContext = {
    path: root, paths: [root], version: sdkVersion(), hostName: 'test', configDir: join(root, 'config'), hasUsers: true,
    log: loggerOf(() => {}), say: () => {}, parseYaml, stringifyYaml,
  };
  const sessions = memorySessions();
  // On disk, as a daemon keeps them, so a removed bot's folder is seen to go.
  const records = fileRecords(context.configDir);
  const problems: string[] = [];
  const { host: plugin, contribution } = pluginHost('bot', context, {
    contracts: CONTRACTS, sessions: () => sessions, records: () => records, alert: (alert) => { problems.push(alert.text); }, grants: [],
  });
  apply(plugin, { root: join(root, 'bots') });
  const { options } = foldHostOptions({
    path: root,
    agents: [{ ...echo({ path: root, pace }), provider: 'base', displayName: 'Base' }],
    resources: fileResources(),
    sessions,
    records,
    users: directory(),
    automations: memoryAutomations(),
  }, [contribution]);
  const host = createHost(options);
  contribution.connects.host = host;

  const client = host.accept(peer());
  await client.handle({ method: 'initialize', params: { clientId: 'soft', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
  await client.handle({ method: 'authenticate', params: { channel: ROOT, resource: RECORD.resource, token: 'soft' } });
  await client.handle({ method: 'x-ahpd/bots/put', params: { id: 'ello', record: { name: 'Ello', provider: 'base' }, createOnly: true } });

  // The seams the plugin wires, over a connection of the plugin's own.
  const conn = plugin.connect();
  await conn.request('initialize', { clientId: 'private-test', protocolVersions: ['0.9.0'] });
  const sender = dispatcher(conn, 'private-test');
  const channels = holders(conn);
  const rows = privateRows((one) => plugin.records(privatesOf(one)));
  const said: string[] = [];
  const privates = privateSessions({
    rows,
    exists: async (uri) => await plugin.sessionOwner(uri) !== undefined,
    create: async (uri, one, owner) => {
      await conn.request('createSession', { channel: uri, provider: 'bot-chat', config: { bot: one }, _meta: { 'ahpd.actsFor': owner, 'ahpd.participant': `bot:${one}` } });
    },
    front: async (uri) => {
      const front = await channels.hold(uri, (state) => state?.['defaultChat']);
      return typeof front === 'string' ? front : undefined;
    },
    send: (chat, action) => channels.hold(chat, () => sender.dispatch(chat, action)),
    title: async (front) => {
      const title = await channels.hold(front, (state) => state?.['title']);
      return typeof title === 'string' ? title : undefined;
    },
    problem: (line) => { said.push(line); },
  });
  return { host, plugin, client, sessions, rows, privates, said, channels, sender, problems, configDir: context.configDir };
}

it('makes the private session on the plugin\'s connection, acting for the bot\'s owner', async () => {
  const one = await hosted();

  const woke = await one.privates.wake(bot(), 'hello');
  expect(one.said).toEqual([]);
  expect(woke).toBe(true);

  const session = (await one.rows.get('ello'))!;
  expect(session).toMatch(/^ahp-session:\//);
  // The plugin's session, whose turns the host checks as soft, never as itself.
  expect(one.sessions.owner(idOf(session))).toBe('plugin:bot');
  expect(one.sessions.actsFor?.(idOf(session))).toBe('user:soft');
});

it('starts the private session\'s Back in its agent\'s default where the bot names no mode', async () => {
  const one = await hosted();

  await one.privates.wake(bot(), 'hello');
  const session = (await one.rows.get('ello'))!;
  const front = (await one.channels.hold(session, (state) => state?.['defaultChat'])) as string;
  const backs = currentBacks((slug) => one.plugin.records(currentBacksOf(slug)));
  await until(async () => await backs.get('ello', front) !== undefined);

  expect(await backs.get('ello', front)).toMatchObject({ agent: 'base', mode: '' });
});

it('renames on a host the Front a Back joined while it had the bot\'s name alone', async () => {
  const one = await hosted();

  await one.privates.wake(bot(), 'hello');
  const session = (await one.rows.get('ello'))!;
  const front = (await one.channels.hold(session, (state) => state?.['defaultChat'])) as string;
  const backs = currentBacks((slug) => one.plugin.records(currentBacksOf(slug)));
  await until(async () => await backs.get('ello', front) !== undefined);
  // The session these seams made is none the plugin knows, so its agent named the Front "Ello", and the host kept that.
  expect(await one.channels.hold(front, (state) => state?.['title'])).toBe('Ello');

  await one.privates.wake(bot(), 'again');

  expect(one.said).toEqual([]);
  expect(await one.channels.hold(front, (state) => state?.['title'])).toBe('Ello · private');
  expect(one.sessions.chatTitle(idOf(session), front)).toBe('Ello · private');
});

/*
 * A Front turn waits on the turn its message becomes in the Back. On 2026-12-29
 * one stayed open 20 hours after its Back had answered. A message that leaves
 * the Back with no turn taking it up, here one removed while a turn ran, must
 * not hold the Front turn open once that turn ends.
 */
it('ends the Front turn whose message was removed from the busy Back, once the Back\'s turn ends', async () => {
  const one = await hosted(20);

  await one.privates.wake(bot(), 'hello');
  const session = (await one.rows.get('ello'))!;
  const front = (await one.channels.hold(session, (state) => state?.['defaultChat'])) as string;
  const active = async (chat: string): Promise<unknown> => one.channels.hold(chat, (state) => state?.['activeTurn']);
  await until(async () => (await active(front)) === undefined);
  const chats = (await one.channels.hold(session, (state) => state?.['chats'])) as { resource: string }[];
  const back = chats.map((chat) => chat.resource).find((chat) => chat !== front)!;
  await until(async () => (await active(back)) === undefined);

  // A long turn somebody typed in the Back, so the next wake's message waits behind it.
  const long = Array.from({ length: 60 }, (_, at) => `word${at}`).join(' ');
  await one.channels.hold(back, () => one.sender.dispatch(back, {
    type: 'chat/turnStarted', turnId: 'typed', startedAt: new Date().toISOString(), message: { text: long, origin: { kind: 'user' } },
  }));
  await until(async () => (await active(back)) !== undefined);

  await one.privates.wake(bot(), 'second');
  await until(async () => (await active(front)) !== undefined);
  const queued = async (): Promise<{ id: string }[]> => ((await one.channels.hold(back, (state) => state?.['queuedMessages'])) ?? []) as { id: string }[];
  await until(async () => (await queued()).length === 1);
  const [waiting] = await queued();

  // Removed before any turn takes it up: no turn of the Back answers it now.
  await one.channels.hold(back, () => one.sender.dispatch(back, { type: 'chat/pendingMessageRemoved', kind: 'queued', id: waiting!.id }));
  expect(await active(front)).toBeDefined();

  await until(async () => (await active(back)) === undefined);
  await until(async () => (await active(front)) === undefined);
  expect(one.problems.some((line) => /no longer holds a message sent to it/.test(line))).toBe(true);
});

it('gives a bot whose owner the host cannot answer for no private session, and a problem line', async () => {
  const one = await hosted();

  expect(await one.privates.wake(bot({ owner: 'team:ops' }), 'hello')).toBe(false);

  expect(await one.rows.get('ello')).toBeUndefined();
  expect(one.said).toEqual([expect.stringMatching(/^ello has no private session, so its wake was dropped: .*team:ops/)]);
});

it('removes the private session\'s row when a person removes the bot', async () => {
  const one = await hosted();
  // The plugin's own private session of Ello, as its first wake makes it.
  await one.privates.wake(bot(), 'hello');
  expect(await one.rows.get('ello')).toBeDefined();

  expect(existsSync(join(one.configDir, privatesOf('ello')))).toBe(true);

  await one.client.handle({ method: 'x-ahpd/bots/remove', params: { id: 'ello' } });

  // The row goes with the bot's folder, and nothing writes it back.
  expect(existsSync(join(one.configDir, 'bots', 'ello'))).toBe(false);
});

it('sends two automation runs on bot-chat with Ello into Ello\'s private session, worded with wake-automation.md', async () => {
  const one = await hosted();
  const automation = 'ahp-automation:/digest';
  await one.client.handle({ method: 'subscribe', params: { channel: AUTOMATIONS } });
  await one.client.handle({
    method: 'dispatchAction',
    params: {
      channel: AUTOMATIONS,
      action: {
        type: 'automation/createRequested', resource: automation,
        definition: { title: 'Digest', enabled: true, message: { text: 'sum up the day' }, session: { provider: 'bot-chat', config: { bot: 'ello' } }, triggers: [] },
      },
    },
  });
  const press = async (requestId: string): Promise<string> =>
    ((await one.client.handle({ method: 'runAutomation', params: { channel: AUTOMATIONS, automation, requestId } })) as { resource: string }).resource;
  const sessionsOf = async (run: string): Promise<string[]> =>
    ((await one.client.handle({ method: 'subscribe', params: { channel: run } })) as { snapshot: { state: { sessions: string[] } } }).snapshot.state.sessions;
  // The plugin's own rows, which its first run writes.
  const rows = privateRows((slug) => one.plugin.records(privatesOf(slug)));

  const first = await press('r1');
  await until(async () => (await sessionsOf(first)).length > 0);
  const session = (await rows.get('ello'))!;
  expect(await sessionsOf(first)).toEqual([session]);
  // The plugin's private session acts for Ello's owner, and speaks for Ello in a group.
  expect(one.sessions.actsFor?.(idOf(session))).toBe('user:soft');
  expect(one.sessions.participant?.(idOf(session))).toBe('bot:ello');
  const front = (await one.channels.hold(session, (state) => state?.['defaultChat'])) as string;
  const texts = async (): Promise<string[]> => ((await one.channels.hold(front, (state) => state?.['turns'])) as { message: { text: string } }[] ?? [])
    .map((turn) => turn.message.text);
  await until(async () => (await texts()).length > 0);
  expect((await texts())[0]).toMatch(/^<context>\nautomation: ahp-automation:\/digest\nevent: its schedule or a person\ntime: [^\n]+\n<\/context>\n\nThe automation ahp-automation:\/digest woke you[\s\S]*sum up the day/);

  const second = await press('r2');
  expect(second).not.toBe(first);
  await until(async () => (await sessionsOf(second)).length > 0);
  expect(await sessionsOf(second)).toEqual([session]);
});

