import { loggerOf } from '../src/log.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, it, vi } from 'vitest';
import { WAIT_MS } from '../../../tools/wait.ts';
import { foldHostOptions, pluginHost } from '../src/plugins/plugins.js';
import { fileSessions, memorySessions } from '../src/sessions/sessions.js';
import { ACTS_FOR_META } from '../src/sessions/actsfor.js';
import { sdkVersion } from '../src/version.js';
import { builtServer, claude, createHost, hostTools, machine, resetSdk, sdk } from './support/host.js';
import { can, directory, hello, peer, signIn } from './users-gate-helpers.js';
import type { HostTool, ToolCall } from '../src/types/host.js';
import type { LoaderContext, PluginPeer } from '../src/types/plugin.js';
import type { SessionStore } from '../src/types/sessions.js';
import type { Grant, Users } from '../src/types/users.js';
import { WORK } from './support/work.js';

vi.mock('@anthropic-ai/claude-agent-sdk', async () => (await import('./support/claude-sdk.js')).fake);

beforeEach(resetSdk);

/*
 * A plugin's session that acts for an owner it names.
 *
 * A plugin makes a session on its own connection, and the session is the
 * plugin's, `plugin:<name>`, which acts as the host. A bot's private session
 * must not: it names the bot's owner under `ahpd.actsFor`, and every turn the
 * plugin sends there is checked as that person. These cases ask a host tool
 * whom its call is for and what it may do, as a model in the session would.
 */

const DIR = mkdtempSync(join(tmpdir(), 'ahpd-acts-for-'));

/** The context every plugin in this repository is handed, without a daemon. */
const context = (): LoaderContext => ({
  path: DIR, paths: [DIR], version: sdkVersion(), hostName: 'test', configDir: DIR, log: loggerOf(() => {}), say: () => {},
});

/** soft reads and writes nothing else; the plugin may do every session and chat thing. */
const PEOPLE: Record<string, Grant[]> = { soft: ['session:read'], boss: ['*:*'], maker: ['session:*', 'chat:*'] };

/** The directory, with the reader a restart asks for a person it has not met. */
const users = (): Users => ({
  ...directory(PEOPLE),
  principalOf: async (id: string) => (PEOPLE[id] === undefined ? undefined : { id, roles: ['r'], can: can(PEOPLE[id]) }),
});

/** A tool that says whom its call is for, and whether it may write a session and read one. */
const who: HostTool = {
  definition: { name: 'who', description: 'who', inputSchema: { type: 'object', properties: {} } },
  run: (_input: Record<string, unknown>, at: ToolCall) =>
    JSON.stringify({ person: at.person(), write: at.may('session:write'), read: at.may('session:read') }),
};

/** A host with users, the `who` tool and the plugin `bots`, whose grants are every session and chat grant. */
function hosting(sessions: SessionStore = memorySessions()) {
  const { host: plugin, contribution } = pluginHost('bots', context(), { grants: ['session:*', 'chat:*'] });
  const { options } = foldHostOptions({
    path: WORK, agents: [claude({ paths: [WORK] })], ...machine(), tools: [who, ...hostTools()], sessions, users: users(),
  }, [contribution]);
  const host = createHost(options);
  for (const one of options.pluginConnects ?? []) one.host = host;
  return { host, plugin, sessions };
}

/** The plugin's connection, opened. */
const connected = async (plugin: ReturnType<typeof hosting>['plugin']): Promise<PluginPeer> => {
  const conn = plugin.connect();
  await conn.request('initialize', { clientId: 'bots', protocolVersions: ['0.9.0'] });
  return conn;
};

/** What a request answered, or the message and code of its refusal. */
const outcome = (asked: Promise<unknown>): Promise<unknown> =>
  asked.then((result) => ({ result }), (error: { message: string; code?: number }) => ({ refused: error.message, code: error.code }));

/** What the newest session's host tool `name` answers, as its model would call it. */
const tool = async (name: string, input: unknown = {}): Promise<string> => {
  const server = builtServer('host') as { tools: { name: string; handler: (input: unknown) => Promise<{ content: { text: string }[] }> }[] } | undefined;
  const found = server?.tools.find((one) => one.name === name);
  return String((await found?.handler(input))?.content[0]?.text);
};

/** What the newest session's `who` tool answers. */
const asked = async (): Promise<{ person: string; write: boolean; read: boolean }> =>
  JSON.parse(await tool('who')) as { person: string; write: boolean; read: boolean };

/** Wait by the clock until `check` holds. */
const until = async (check: () => boolean): Promise<void> => {
  const end = Date.now() + WAIT_MS;
  while (!check()) {
    if (Date.now() > end) throw new Error('still waiting');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

it('checks a tool call in the session with the named person\'s grants and no more', async () => {
  const { plugin } = hosting();
  const conn = await connected(plugin);

  await conn.request('createSession', { channel: 'ahp-session:/acts', provider: 'claude', _meta: { [ACTS_FOR_META]: 'user:soft' } });

  // soft reads and does not write, though the plugin's own grants would.
  expect(await asked()).toEqual({ person: 'soft', write: false, read: true });
});

it('checks a turn the plugin sent in the session as the named person', async () => {
  const { plugin } = hosting();
  const conn = await connected(plugin);
  await conn.request('createSession', { channel: 'ahp-session:/turn', provider: 'claude', _meta: { [ACTS_FOR_META]: 'user:soft' } });
  const opened = await conn.request('subscribe', { channel: 'ahp-session:/turn' }) as { snapshot: { state: { defaultChat: string } } };
  const chat = opened.snapshot.state.defaultChat;
  await conn.request('subscribe', { channel: chat });

  conn.notify('dispatchAction', {
    channel: chat, clientSeq: 1,
    action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { text: 'hello', origin: { kind: 'agent' } } },
  });
  await until(() => sdk.said.includes('hello'));

  expect(await asked()).toEqual({ person: 'soft', write: false, read: true });
});

it('refuses an owner the host cannot answer for', async () => {
  const { plugin } = hosting();
  const conn = await connected(plugin);

  for (const owner of ['user:nobody', 'team:ops', 'project:web', 'plugin:other', 'user:', 7]) {
    const said = await outcome(conn.request('createSession', { channel: `ahp-session:/no-${String(owner).replace(/\W/g, '')}`, provider: 'claude', _meta: { [ACTS_FOR_META]: owner } }));
    expect(said).toMatchObject({ refused: expect.stringMatching(/cannot be made/) });
  }
});

it('refuses a person\'s connection that names an owner', async () => {
  const { host } = hosting();
  const client = host.accept(peer());
  await hello(client, 'boss');
  await signIn(client, 'boss');

  const said = await outcome(client.handle({ method: 'createSession', params: { channel: 'ahp-session:/person', provider: 'claude', _meta: { [ACTS_FOR_META]: 'user:soft' } } }));

  expect(said).toMatchObject({ refused: expect.stringMatching(/Only a plugin's own connection/) });
});

it('acts as the host in a plugin\'s session that names no owner', async () => {
  const { plugin, sessions } = hosting();
  const conn = await connected(plugin);

  await conn.request('createSession', { channel: 'ahp-session:/plain', provider: 'claude' });

  expect(sessions.owner('plain')).toBe('plugin:bots');
  expect(sessions.actsFor?.('plain')).toBeUndefined();
  // No turn runs and nobody stands behind the plugin's own session.
  expect((await asked()).person).toBe('plugin:bots');
});

it('keeps the owner it acts for with the session, so a restart acts for the same person', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-acts-for-store-'));
  const first = hosting(fileSessions({ dir }));
  const conn = await connected(first.plugin);
  await conn.request('createSession', { channel: 'ahp-session:/kept', provider: 'claude', _meta: { [ACTS_FOR_META]: 'user:soft' } });
  expect(first.sessions.owner('kept')).toBe('plugin:bots');
  expect(first.sessions.actsFor?.('kept')).toBe('user:soft');
  await first.host.close();

  // The successor reads the row off disk, and opens the session from its transcript.
  sdk.sessions.push({ sessionId: 'kept', lastModified: Date.now(), cwd: WORK, createdAt: Date.now(), summary: 'Kept' });
  const second = hosting(fileSessions({ dir }));
  expect(second.sessions.actsFor?.('kept')).toBe('user:soft');
  const again = await connected(second.plugin);
  const built = sdk.built.length;
  const opened = await again.request('subscribe', { channel: 'ahp-session:/kept' }) as { snapshot: { state: { defaultChat: string } } };
  const chat = opened.snapshot.state.defaultChat;
  await again.request('subscribe', { channel: chat });
  // A restored session starts its process at its first turn.
  again.notify('dispatchAction', {
    channel: chat, clientSeq: 1,
    action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { text: 'again', origin: { kind: 'agent' } } },
  });
  await until(() => sdk.built.length > built && sdk.said.includes('again'));

  // Nobody has signed in since, and the call is still soft's.
  expect(await asked()).toEqual({ person: 'soft', write: false, read: true });
});

it('makes a session from it that acts for the same person, and never as the host', async () => {
  const { plugin, sessions } = hosting();
  const conn = await connected(plugin);
  await conn.request('createSession', { channel: 'ahp-session:/parent', provider: 'claude', _meta: { [ACTS_FOR_META]: 'user:maker' } });

  const said = await tool('create_session', { relationship: 'independent', workspace: WORK, title: 'Child', prompt: 'go', worktree: false });
  const child = /ahp-session:\/([0-9a-f-]+)|claude\/([0-9a-f-]+)/.exec(said);
  const id = child?.[1] ?? child?.[2];

  expect(id).toBeDefined();
  expect(sessions.owner(id!)).toBe('plugin:bots');
  expect(sessions.actsFor?.(id!)).toBe('user:maker');
});

it('refuses a new session to soft, who may not write one, though the plugin may', async () => {
  const { plugin } = hosting();
  const conn = await connected(plugin);
  await conn.request('createSession', { channel: 'ahp-session:/reader', provider: 'claude', _meta: { [ACTS_FOR_META]: 'user:soft' } });

  const said = await tool('create_session', { relationship: 'independent', workspace: WORK, title: 'Child', prompt: 'go', worktree: false });

  expect(said).toMatch(/soft may not session:write/);
});
