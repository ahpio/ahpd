import { loggerOf } from '../src/log.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, it, vi } from 'vitest';
import { WAIT_MS } from '../../../tools/wait.ts';
import { foldHostOptions, pluginHost } from '../src/plugins/plugins.js';
import { memorySessions } from '../src/sessions/sessions.js';
import { memoryGroups } from '../src/groups/memory.js';
import { ACTS_FOR_META } from '../src/sessions/actsfor.js';
import { PARTICIPANT_META } from '../src/groups/participants.js';
import { sdkVersion } from '../src/version.js';
import { builtServer, claude, createHost, hostTools, machine, resetSdk, sdk } from './support/host.js';
import { can, directory } from './users-gate-helpers.js';
import type { LoaderContext, PluginPeer } from '../src/types/plugin.js';
import type { SessionStore } from '../src/types/sessions.js';
import type { Grant, Users } from '../src/types/users.js';
import { WORK } from './support/work.js';

vi.mock('@anthropic-ai/claude-agent-sdk', async () => (await import('./support/claude-sdk.js')).fake);

beforeEach(resetSdk);

/*
 * Seats of one owner, kept apart in the session tools.
 *
 * Two sessions that act for one owner are that owner to every other check.
 * A participant is blind until its plugin sets `seatReads(participant, true)`:
 * a blind participant's sessions and the sessions of any other participant
 * do not see each other, both ways. A session that speaks for nobody, such as
 * the owner's own, still sees them all.
 */

const DIR = mkdtempSync(join(tmpdir(), 'ahpd-seats-'));

const context = (): LoaderContext => ({
  path: DIR, paths: [DIR], version: sdkVersion(), hostName: 'test', configDir: DIR, log: loggerOf(() => {}), say: () => {},
});

/** soft makes groups and a plugin's session acts for soft. */
const PEOPLE: Record<string, Grant[]> = { soft: ['session:read', 'session:write', 'session:create', 'chat:*'], boss: ['*:*'] };

const users = (): Users => ({
  ...directory(PEOPLE),
  principalOf: async (id: string) => (PEOPLE[id] === undefined ? undefined : { id, roles: ['r'], can: can(PEOPLE[id]) }),
});

/** A host with users, groups, Claude and the plugin `bots`. */
function hosting(sessions: SessionStore = memorySessions()) {
  const { host: plugin, contribution } = pluginHost('bots', context(), { grants: ['session:*', 'chat:*'] });
  const { options } = foldHostOptions({
    path: WORK, agents: [claude({ paths: [WORK] })], ...machine(), tools: hostTools(), sessions, users: users(), groups: memoryGroups(),
  }, [contribution]);
  const host = createHost(options);
  for (const one of options.pluginConnects ?? []) one.host = host;
  return { host, plugin, sessions };
}

const connected = async (plugin: ReturnType<typeof hosting>['plugin']): Promise<PluginPeer> => {
  const conn = plugin.connect();
  await conn.request('initialize', { clientId: 'bots', protocolVersions: ['0.9.0'] });
  return conn;
};

const outcome = (asked: Promise<unknown>): Promise<unknown> =>
  asked.then((result) => ({ result }), (error: { message: string; code?: number }) => ({ refused: error.message, code: error.code }));

/** Wait by the clock until `check` holds. */
const until = async (check: () => boolean): Promise<void> => {
  const end = Date.now() + WAIT_MS;
  while (!check()) {
    if (Date.now() > end) throw new Error('still waiting');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

/** What the newest session's host tool `name` answers, as its model would call it. */
const tool = async (name: string, input: unknown = {}): Promise<string> => {
  const server = builtServer('host') as { tools: { name: string; handler: (input: unknown) => Promise<{ content: { text: string }[] }> }[] } | undefined;
  const found = server?.tools.find((one) => one.name === name);
  return String((await found?.handler(input))?.content[0]?.text);
};

/** The plugin's session for soft, speaking for `participant` (none where `undefined`), with a turn of its own so its tools are called as soft. */
const backOf = async (conn: PluginPeer, channel: string, participant: string | undefined = 'bots:ello') => {
  const speaks = participant === undefined ? {} : { [PARTICIPANT_META]: participant };
  await conn.request('createSession', { channel, provider: 'claude', _meta: { [ACTS_FOR_META]: 'user:soft', ...speaks } });
  const opened = await conn.request('subscribe', { channel }) as { snapshot: { state: { defaultChat: string } } };
  await conn.request('subscribe', { channel: opened.snapshot.state.defaultChat });
  conn.notify('dispatchAction', {
    channel: opened.snapshot.state.defaultChat, clientSeq: 1,
    action: { type: 'chat/turnStarted', turnId: `${channel}-t1`, startedAt: new Date().toISOString(), message: { text: `look ${channel}`, origin: { kind: 'agent' } } },
  });
  await until(() => sdk.said.includes(`look ${channel}`));
};


it('lets two seats of one owner see each other where both are set to see', async () => {
  const { plugin } = hosting();
  const conn = await connected(plugin);
  await plugin.seatReads('bots:ello', true);
  await plugin.seatReads('bots:ollo', true);
  await backOf(conn, 'ahp-session:/ello', 'bots:ello');
  await backOf(conn, 'ahp-session:/ollo', 'bots:ollo');

  expect(await tool('list_sessions', {})).toContain('ahp-session:/ello');
  expect(await tool('get_session_context', { session: 'ahp-session:/ello', detail: 'full' })).toContain('look ahp-session:/ello');
});

it('holds a seat nobody set as blind: hidden from a seat that sees, and refused a message', async () => {
  const { plugin } = hosting();
  const conn = await connected(plugin);
  await plugin.seatReads('bots:ollo', true);
  await backOf(conn, 'ahp-session:/ello', 'bots:ello');
  await backOf(conn, 'ahp-session:/ollo', 'bots:ollo');

  expect(await tool('list_sessions', {})).not.toContain('ahp-session:/ello');
  expect(await tool('get_session_context', { session: 'ahp-session:/ello', detail: 'full' })).not.toContain('look ahp-session:/ello');
  expect(await tool('send_message', { session: 'ahp-session:/ello', message: 'hello' })).toMatch(/session:others/);
  expect(sdk.said).not.toContain('hello');
});

it('keeps a blind seat out of another seat and out of its owner\'s own sessions', async () => {
  const { plugin } = hosting();
  const conn = await connected(plugin);
  await plugin.seatReads('bots:ello', true);
  await backOf(conn, 'ahp-session:/ello', 'bots:ello');
  await backOf(conn, 'ahp-session:/plain', undefined);
  await backOf(conn, 'ahp-session:/ollo', 'bots:ollo');

  const listed = await tool('list_sessions', {});
  expect(listed).not.toContain('ahp-session:/ello');
  expect(listed).not.toContain('ahp-session:/plain');
  expect(await tool('get_session_context', { session: 'ahp-session:/plain', detail: 'full' })).not.toContain('look ahp-session:/plain');
});

it('lets the owner\'s own session see a blind seat, and opens it when the seat is set to see', async () => {
  const { plugin } = hosting();
  const conn = await connected(plugin);
  await plugin.seatReads('bots:ollo', true);
  await backOf(conn, 'ahp-session:/ello', 'bots:ello');
  await backOf(conn, 'ahp-session:/plain', undefined);
  expect(await tool('get_session_context', { session: 'ahp-session:/ello', detail: 'full' })).toContain('look ahp-session:/ello');

  await backOf(conn, 'ahp-session:/ollo', 'bots:ollo');
  expect(await tool('list_sessions', {})).not.toContain('ahp-session:/ello');
  await plugin.seatReads('bots:ello', true);
  expect(await tool('list_sessions', {})).toContain('ahp-session:/ello');
  await plugin.seatReads('bots:ello', false);
  expect(await tool('list_sessions', {})).not.toContain('ahp-session:/ello');
});

it('refuses a seat of another plugin\'s kind', async () => {
  const { plugin } = hosting();
  await expect(plugin.seatReads('bot:ello', false)).rejects.toThrow(/not of bots's own kind/);
  await expect(plugin.seatReads('bots:', false)).rejects.toThrow(/not of bots's own kind/);
});
