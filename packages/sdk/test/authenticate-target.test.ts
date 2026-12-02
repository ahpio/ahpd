import { beforeEach, expect, it, vi } from 'vitest';
import { ROOT } from '../src/host.js';
import { actions, claude, createHost, hello, machine, peer, resetSdk, sdk, sendAnswered, sessionQueries, settle } from './support/host.js';
import type { Fake } from './support/claude-sdk.js';
import { WORK } from './support/work.js';
import { uriOf } from '../src/resources/fileuri.js';

/*
 * A token aimed at one MCP server, with `authenticate`'s `target`.
 *
 * A client that answers one server's sign-in names that server by its session
 * and its customization id, and the protocol has the host give the token to
 * that server alone: never to a server beside it, another session, or a
 * backend's own resource, even when they share the resource. A target the host
 * cannot find is `-32602`.
 * https://github.com/microsoft/agent-host-protocol/blob/0b7b7f9f4ceb2fbd8846557416f765ac73da647d/docs/specification/authentication.md#L117-L155
 *
 * `src/mcp.js` is mocked because the real one reads the person's own
 * `~/.claude.json` and fetches each server's protected resource off the
 * network. Two of these servers share one resource, as two servers behind one
 * authorization server do, and the third shares the Claude backend's own.
 */

vi.mock('@anthropic-ai/claude-agent-sdk', async () => (await import('./support/claude-sdk.js')).fake);

vi.mock('../../agent-claude/src/mcp.js', () => ({
  // The host offers none of its own here.
  toClaudeMcpServers: () => ({}),
  serversFor: () => ({
    desk: { type: 'http', url: 'https://desk.example/desk' },
    tickets: { type: 'http', url: 'https://desk.example/tickets' },
    keys: { type: 'http', url: 'https://api.anthropic.com/mcp' },
  }),
  urlOf: (config: { url?: string }) => config.url,
  protectedResource: async (url: string) => ({
    resource: url.startsWith('https://api.anthropic.com/') ? 'https://api.anthropic.com' : 'https://desk.example/',
    authorization_servers: ['https://login.example'],
  }),
}));

beforeEach(resetSdk);

const DIR = WORK;
const DESK = 'https://desk.example/';
const ANTHROPIC = 'https://api.anthropic.com';
const ONE = 'ahp-session:/one';
const TWO = 'ahp-session:/two';
const THREE = 'ahp-session:/three';

/** A target, as a client names the server whose sign-in it answers. */
const at = (session: string, customizationId: string) => ({ kind: 'mcpServer', session, customizationId });

/** A server's row id: no file here declares a server, so each is named by its internal uri. */
const serverId = (name: string): string => `claude-internal:/mcp/${name}#mcp=${name}`;

/**
 * One client with two Claude sessions, each with three servers that wait for a
 * sign-in, and the CLI each session runs.
 *
 * A skill too, so each session publishes a customization that is not a server.
 */
const twoSessions = async (agent = claude({ paths: [DIR] }), said: string[] = []) => {
  sdk.init = { commands: [{ name: 'review', description: 'A review pass' }] };
  sdk.skills.push({ name: 'review', description: 'A review pass' });
  sdk.mcp = [
    { name: 'desk', status: 'needs-auth' },
    { name: 'tickets', status: 'needs-auth' },
    { name: 'keys', status: 'needs-auth' },
  ];
  const host = createHost({ path: DIR, agents: [agent], ...machine(), onEvent: (line) => { said.push(line); } });
  const wire = peer();
  const client = host.accept(wire);
  await client.handle(hello(['0.9.0']));
  const opened = async (uri: string): Promise<Fake> => {
    await client.handle({
      method: 'createSession',
      params: { channel: uri, provider: 'claude', workingDirectories: [uriOf(DIR)] },
    });
    await client.handle({ method: 'subscribe', params: { channel: uri } });
    // The CLI its first send starts, whose `describe` answers on its own
    // clock; the servers' states arrive with it.
    await sendAnswered(client, uri);
    await settle(8);
    const cli = sessionQueries().at(-1);
    if (cli === undefined) throw new Error(`no CLI runs for ${uri}`);
    return cli;
  };
  const one = await opened(ONE);
  const two = await opened(TWO);
  return { client, wire, one, two };
};

/** The `Authorization` header a session's CLI was last given for one of its servers. */
const header = (cli: Fake, server: string): string | undefined =>
  (cli.options.mcpServers as Record<string, { headers?: Record<string, string> }> | undefined)?.[server]?.headers?.Authorization;

/**
 * The key the last session's CLI runs on: its own `env`'s, or the daemon's when
 * it has none.
 */
const spent = (): string | undefined => {
  const env = sessionQueries().at(-1)?.options.env as Record<string, string> | undefined;
  return env === undefined ? process.env.ANTHROPIC_API_KEY : env.ANTHROPIC_API_KEY;
};

it('gives a targeted token to that server in that session alone', async () => {
  const { client, one, two } = await twoSessions();
  await expect(client.handle({
    method: 'authenticate',
    params: { channel: ROOT, resource: DESK, token: 'tickets-two', target: at(TWO, serverId('tickets')) },
  })).resolves.toEqual({});
  await settle(8);

  expect(header(two, 'tickets')).toBe('Bearer tickets-two');
  // Not the server beside it, which waits for the same resource.
  expect(header(two, 'desk')).toBeUndefined();
  // And nothing in the other session, whose servers wait for it too.
  expect(header(one, 'desk')).toBeUndefined();
  expect(header(one, 'tickets')).toBeUndefined();
  expect(sdk.mcpReconnected).toEqual(['tickets']);
});

it('gives a renewal to a server that has already signed in', async () => {
  const { client, two } = await twoSessions();
  await client.handle({
    method: 'authenticate',
    params: { channel: ROOT, resource: DESK, token: 'tickets-first', target: at(TWO, serverId('tickets')) },
  });
  await settle(8);
  // Connected on the first token, so the server waits for nothing.
  sdk.mcp = [
    { name: 'desk', status: 'needs-auth' },
    { name: 'tickets', status: 'connected' },
    { name: 'keys', status: 'needs-auth' },
  ];
  await client.handle({
    method: 'authenticate',
    params: { channel: ROOT, resource: DESK, token: 'tickets-renewed', target: at(TWO, serverId('tickets')) },
  });
  await settle(8);
  expect(header(two, 'tickets')).toBe('Bearer tickets-renewed');
  expect(header(two, 'desk')).toBeUndefined();
});

/*
 * VS Code refuses a target only for a kind other than an MCP server, and for
 * one naming no MCP server of an existing session, in its words.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentService.ts#L2155-L2164
 */
it('refuses a target it cannot find in VS Code\'s words, and gives the token to nobody', async () => {
  const { client } = await twoSessions();
  const state = (await client.handle({ method: 'subscribe', params: { channel: TWO } }) as {
    snapshot: { state: { customizations: { id: string; type: string }[] } };
  }).snapshot.state;
  const skills = state.customizations.find((one) => one.type !== 'mcpServer');
  expect(skills).toBeDefined();

  for (const target of [{ ...at(TWO, serverId('tickets')), kind: 'hostOwned' }, serverId('tickets')]) {
    await expect(client.handle({
      method: 'authenticate',
      params: { channel: ROOT, resource: DESK, token: 'lost', target },
    })).rejects.toMatchObject({ code: -32602, message: 'Unsupported authentication target kind' });
  }
  for (const target of [at('ahp-session:/nowhere', serverId('tickets')), at(TWO, serverId('nowhere')), at(TWO, skills?.id ?? '')]) {
    await expect(client.handle({
      method: 'authenticate',
      params: { channel: ROOT, resource: DESK, token: 'lost', target },
    })).rejects.toMatchObject({ code: -32602, message: 'Authentication target must identify an MCP server in an existing session' });
  }
  await settle(8);
  expect(sdk.mcpDeclared).toEqual([]);
});

/*
 * A session declares the servers its CLI starts with before that CLI answers,
 * so the customization id a client reads is one a target may name from the
 * session's first moment.
 */
it('accepts a target naming a server its session declares before the CLI starts', async () => {
  const agent = claude({ paths: [DIR], preset: { cliStart: 'send' } });
  const host = createHost({ path: DIR, agents: [agent], ...machine() });
  const client = host.accept(peer());
  await client.handle(hello(['0.9.0']));
  await client.handle({
    method: 'createSession',
    params: { channel: ONE, provider: 'claude', workingDirectories: [uriOf(DIR)] },
  });
  // No first send: the session is provisional and its CLI has not started.
  await expect(client.handle({
    method: 'authenticate',
    params: { channel: ROOT, resource: DESK, token: 'before', target: at(ONE, serverId('tickets')) },
  })).resolves.toEqual({});
  await settle(8);
});

it('takes a targeted token whatever resource it names, as VS Code\'s, and hands it to no server beside its target', async () => {  const { client, two } = await twoSessions();
  // A resource this host advertises, for the backend itself, and not the one
  // this server waits for.
  await expect(client.handle({
    method: 'authenticate',
    params: { channel: ROOT, resource: ANTHROPIC, token: 'sk-wrong', target: at(TWO, serverId('tickets')) },
  })).resolves.toEqual({});
  await settle(8);
  // The server the client aimed at takes it, whichever resource the token
  // names; the ones beside it, waiting for the same resource, do not.
  expect(header(two, 'tickets')).toBe('Bearer sk-wrong');
  expect(header(two, 'desk')).toBeUndefined();
  expect(header(two, 'keys')).toBeUndefined();
});

it('never starts a session on a token aimed at a server, even one that shares the backend\'s resource', async () => {
  const { client, two } = await twoSessions();
  await client.handle({
    method: 'authenticate',
    params: { channel: ROOT, resource: ANTHROPIC, token: 'sk-keys', target: at(TWO, serverId('keys')) },
  });
  await settle(8);
  expect(header(two, 'keys')).toBe('Bearer sk-keys');

  await client.handle({
    method: 'createSession',
    params: { channel: THREE, provider: 'claude', workingDirectories: [uriOf(DIR)] },
  });
  await settle(8);
  // The token is that server's, and an agent-level resource never gets it.
  expect(spent()).toBe(process.env.ANTHROPIC_API_KEY);
});

it('withdraws a targeted token and keeps the one pushed for the resource', async () => {
  const { client } = await twoSessions();
  await client.handle({
    method: 'authenticate',
    params: { channel: ROOT, resource: ANTHROPIC, token: 'sk-agent' },
  });
  await client.handle({
    method: 'authenticate',
    params: { channel: ROOT, resource: ANTHROPIC, token: 'sk-keys', target: at(TWO, serverId('keys')) },
  });
  await settle(8);
  await expect(client.handle({
    method: 'authenticate',
    params: { channel: ROOT, resource: ANTHROPIC, token: '', target: at(TWO, serverId('keys')) },
  })).resolves.toEqual({});

  await client.handle({
    method: 'createSession',
    params: { channel: THREE, provider: 'claude', workingDirectories: [uriOf(DIR)] },
  });
  await sendAnswered(client, THREE);
  await settle(8);
  // Revoked "limited to `target`", so the client's token for the backend stands.
  expect(spent()).toBe('sk-agent');
});

it('hands a targeted token\'s expiresIn to its session, which a nested session hands on', async () => {
  const heard: unknown[][] = [];
  const inner = claude({ paths: [DIR] });
  const recording = {
    ...inner,
    create: (start: Parameters<typeof inner.create>[0]) => {
      const made = inner.create(start);
      const own = made.authenticated?.bind(made);
      return Object.assign(made, {
        authenticated: async (...args: [string, string, string?, number?]) => { heard.push(args); return await own?.(...args) ?? false; },
      });
    },
  };
  const { client } = await twoSessions(recording);
  await client.handle({
    method: 'authenticate',
    params: { channel: ROOT, resource: DESK, token: 'tickets-short', expiresIn: 60, target: at(TWO, serverId('tickets')) },
  });
  await client.handle({
    method: 'authenticate',
    params: { channel: ROOT, resource: DESK, token: 'tickets-long', target: at(TWO, serverId('tickets')) },
  });
  await settle(8);
  expect(heard).toEqual([
    [DESK, 'tickets-short', serverId('tickets'), 60],
    [DESK, 'tickets-long', serverId('tickets'), undefined],
  ]);
});

/** The Claude agent with its sessions' `expired` taken away, as a backend that has none. */
const withoutExpiry = () => {
  const inner = claude({ paths: [DIR] });
  return {
    ...inner,
    create: (start: Parameters<typeof inner.create>[0]) => Object.assign(inner.create(start), { expired: undefined }),
  };
};

/** The Claude agent with its sessions' `expired` answering that the server is not its own. */
const refusingExpiry = () => {
  const inner = claude({ paths: [DIR] });
  return {
    ...inner,
    create: (start: Parameters<typeof inner.create>[0]) => Object.assign(inner.create(start), { expired: async () => false }),
  };
};

/** The Claude agent whose sessions' `expired` calls are kept, as `[resource, server]`. */
const recordingExpiry = (heard: [string, string][]) => {
  const inner = claude({ paths: [DIR] });
  return {
    ...inner,
    create: (start: Parameters<typeof inner.create>[0]) => {
      const made = inner.create(start);
      const own = made.expired?.bind(made);
      return Object.assign(made, {
        expired: async (resource: string, server: string) => {
          heard.push([resource, server]);
          return await own?.(resource, server) ?? false;
        },
      });
    },
  };
};

/** The `auth/required` notifications with reason `expired` a client was sent. */
const expiredNotes = (wire: ReturnType<typeof peer>) => wire.notes.filter((one) => one.method === 'auth/required'
  && (one.params as { reason?: unknown }).reason === 'expired');

it('tells the backend of a targeted revoke, and sends its client no auth/required', async () => {
  const heard: [string, string][] = [];
  const { client, wire } = await twoSessions(recordingExpiry(heard));
  await client.handle({
    method: 'authenticate',
    params: { channel: ROOT, resource: DESK, token: 'tickets-token', target: at(TWO, serverId('tickets')) },
  });
  await settle(8);
  await expect(client.handle({
    method: 'authenticate',
    params: { channel: ROOT, resource: DESK, token: '', target: at(TWO, serverId('tickets')) },
  })).resolves.toEqual({});
  await settle(8);
  // The target's own server, in the session the target names.
  expect(heard).toEqual([[DESK, serverId('tickets')]]);
  // The client that revoked already knows, so nothing is told.
  expect(expiredNotes(wire)).toEqual([]);
});

it('tells no backend of an untargeted revoke, and sends no auth/required', async () => {
  const heard: [string, string][] = [];
  const { client, wire } = await twoSessions(recordingExpiry(heard));
  await client.handle({
    method: 'authenticate',
    params: { channel: ROOT, resource: DESK, token: 'both' },
  });
  await settle(8);
  await expect(client.handle({
    method: 'authenticate',
    params: { channel: ROOT, resource: DESK, token: '' },
  })).resolves.toEqual({});
  await settle(8);
  expect(heard).toEqual([]);
  expect(expiredNotes(wire)).toEqual([]);
});

it('draws an expired targeted token on its server, and sends the client no auth/required', async () => {
  const { client, wire, two } = await twoSessions();
  vi.useFakeTimers();
  try {
    await client.handle({
      method: 'authenticate',
      params: { channel: ROOT, resource: DESK, token: 'tickets-short', expiresIn: 60, target: at(TWO, serverId('tickets')) },
    });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(header(two, 'tickets')).toBe('Bearer tickets-short');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(expiredNotes(wire)).toEqual([]);
    expect(header(two, 'tickets')).toBeUndefined();
    const states = actions(wire, TWO).map((one) => one.action)
      .filter((action) => action.type === 'session/mcpServerStateChanged' && action.id === serverId('tickets'));
    expect(states.at(-1)?.state).toMatchObject({ kind: 'authRequired', reason: 'expired', resource: { resource: DESK } });
  }
  finally {
    vi.useRealTimers();
  }
});

it('says a targeted token ran out on the session of its server where the backend takes no expiry', async () => {
  const { client, wire } = await twoSessions(withoutExpiry());
  vi.useFakeTimers();
  try {
    await client.handle({
      method: 'authenticate',
      params: { channel: ROOT, resource: DESK, token: 'tickets-short', expiresIn: 60, target: at(TWO, serverId('tickets')) },
    });
    await vi.advanceTimersByTimeAsync(60_000);
    // On the session that server belongs to, which is where its requirement is drawn.
    expect(expiredNotes(wire)).toEqual([{
      method: 'auth/required',
      params: { channel: TWO, resource: { resource: DESK }, reason: 'expired' },
    }]);
  }
  finally {
    vi.useRealTimers();
  }
});

it('says a targeted token ran out where the backend answers that the server is not its own', async () => {
  const { client, wire } = await twoSessions(refusingExpiry());
  vi.useFakeTimers();
  try {
    // A resource the server does not publish, and a backend that takes no
    // expiry for it, so the host says it itself.
    await client.handle({
      method: 'authenticate',
      params: { channel: ROOT, resource: ANTHROPIC, token: 'sk-short', expiresIn: 60, target: at(TWO, serverId('tickets')) },
    });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(expiredNotes(wire).map((one) => one.params)).toEqual([
      expect.objectContaining({ channel: TWO, resource: expect.objectContaining({ resource: ANTHROPIC }), reason: 'expired' }),
    ]);
  }
  finally {
    vi.useRealTimers();
  }
});

it('says nothing of a token renewed while its expiry is still being taken', async () => {
  let took: (taken: boolean) => void = () => {};
  let asked = 0;
  const inner = claude({ paths: [DIR] });
  const slow = {
    ...inner,
    create: (start: Parameters<typeof inner.create>[0]) => Object.assign(inner.create(start), {
      expired: () => new Promise<boolean>((resolve) => { asked += 1; took = resolve; }),
    }),
  };
  const { client, wire } = await twoSessions(slow);
  vi.useFakeTimers();
  try {
    await client.handle({
      method: 'authenticate',
      params: { channel: ROOT, resource: DESK, token: 'tickets-first', expiresIn: 60, target: at(TWO, serverId('tickets')) },
    });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(asked).toBe(1);
    // The server has not answered yet when the client renews the same key.
    await client.handle({
      method: 'authenticate',
      params: { channel: ROOT, resource: DESK, token: 'tickets-renewed', target: at(TWO, serverId('tickets')) },
    });
    // The backend takes nothing, as a session without the server would, but
    // the key is back by the time it says so.
    took(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(expiredNotes(wire)).toEqual([]);
  }
  finally {
    vi.useRealTimers();
  }
});

it('logs a chat that cannot take an expiry, once, and tells its client', async () => {
  const said: string[] = [];
  const inner = claude({ paths: [DIR] });
  const throwing = {
    ...inner,
    create: (start: Parameters<typeof inner.create>[0]) => Object.assign(inner.create(start), {
      expired: async () => { throw new Error('the CLI is gone'); },
    }),
  };
  const { client, wire } = await twoSessions(throwing, said);
  vi.useFakeTimers();
  try {
    await client.handle({
      method: 'authenticate',
      params: { channel: ROOT, resource: DESK, token: 'tickets-short', expiresIn: 60, target: at(TWO, serverId('tickets')) },
    });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(expiredNotes(wire).map((one) => one.params)).toEqual([
      expect.objectContaining({ channel: TWO, resource: expect.objectContaining({ resource: DESK }), reason: 'expired' }),
    ]);
    expect(said.filter((line) => line.includes('could not take the expired token'))).toEqual([
      `${TWO}'s chat could not take the expired token for ${DESK}: the CLI is gone`,
    ]);
  }
  finally {
    vi.useRealTimers();
  }
});
