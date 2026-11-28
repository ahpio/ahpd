import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import type { Bag, Session } from '@ahpd/sdk';

/*
 * An MCP server's sign-in, as a client's token moves it.
 *
 * A token a client pushes is the server's `Authorization` header, and the
 * server is asked to connect again with it. The server stays one that waits
 * for a sign-in until that reconnect succeeds.
 *
 * `src/mcp.js`'s `protectedResource` is mocked because the real one fetches
 * the server's metadata off the network.
 */

const sdk = vi.hoisted(() => ({
  /** The MCP servers the CLI reports. */
  mcp: [] as Record<string, unknown>[],
  /** What `reconnectMcpServer` does, by default nothing. */
  reconnect: async (_name: string): Promise<void> => {},
  /** Each set of servers the session declared, in order. */
  declared: [] as Record<string, Record<string, unknown>>[],
  /** Each server the session asked to reconnect, in order. */
  reconnected: [] as string[],
}));

vi.mock('@anthropic-ai/claude-agent-sdk', async () => (await import('../../sdk/test/support/warmed.js')).warmed({
  createSdkMcpServer: (given: Record<string, unknown>) => ({ type: 'sdk', name: given.name, tools: given.tools }),
  getSessionMessages: async () => [],
  query: ({ prompt }: { prompt: AsyncIterable<unknown>; options: Record<string, unknown> }) => {
    let close = (): void => {};
    const closed = new Promise<void>((resolve) => { close = resolve; });
    return {
      async *[Symbol.asyncIterator]() {
        await prompt[Symbol.asyncIterator]().next();
        await closed;
      },
      interrupt: async () => {},
      setPermissionMode: async () => {},
      setModel: async () => {},
      applyFlagSettings: async () => {},
      toggleMcpServer: async () => {},
      reconnectMcpServer: async (name: string) => {
        sdk.reconnected.push(name);
        await sdk.reconnect(name);
      },
      setMcpServers: async (servers: Record<string, Record<string, unknown>>) => {
        sdk.declared.push(structuredClone(servers));
      },
      initializationResult: async () => ({}),
      mcpServerStatus: async () => sdk.mcp,
      reloadSkills: async () => ({ skills: [] }),
      reloadPlugins: async () => ({ plugins: [] }),
      supportedModels: async () => [],
      streamInput: async () => {},
      close,
    };
  },
}));

vi.mock('../src/mcp.js', async (original) => ({
  ...await original<typeof import('../src/mcp.js')>(),
  protectedResource: async () => ({ resource: RESOURCE, authorization_servers: ['https://login.example.com'] }),
}));

const { createSession } = await import('../src/session.js');

const RESOURCE = 'https://docs.example.com/';
const SERVER = 'claude-internal:/mcp/docs#mcp=docs';

const CONFIG = mkdtempSync(join(tmpdir(), 'ahpd-mcp-sign-in-config-'));
const configBefore = process.env.CLAUDE_CONFIG_DIR;
process.env.CLAUDE_CONFIG_DIR = CONFIG;
afterAll(() => {
  if (configBefore === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = configBefore;
});

beforeEach(() => {
  sdk.mcp = [{ name: 'docs', status: 'needs-auth' }];
  sdk.reconnect = async () => {};
  sdk.declared = [];
  sdk.reconnected = [];
});

const settle = async (times = 30): Promise<void> => {
  for (let i = 0; i < times; i++) await new Promise((r) => { setImmediate(r); });
};

/** A session with one remote server that waits for a sign-in, its CLI started by a first send. */
async function signingIn(): Promise<{ session: Session; sent: Bag[]; logged: string[] }> {
  const sent: Bag[] = [];
  const logged: string[] = [];
  const session = createSession({
    uri: 'ahp-session:/sign-in',
    chatUri: 'ahp-chat:/sign-in',
    cwd: mkdtempSync(join(tmpdir(), 'ahpd-mcp-sign-in-')),
    mcpServers: { docs: { type: 'http', url: 'https://docs.example.com/mcp' } },
    log: (line) => { logged.push(line); },
    emit: (_channel, action) => { sent.push(action as Bag); },
  });
  await settle();
  session.sendMessage('t1', 'go');
  await settle();
  return { session, sent, logged };
}

/** The `Authorization` header the session last declared for the server. */
const header = (): unknown => (sdk.declared.at(-1)?.docs?.headers as Bag | undefined)?.Authorization;

it('keeps a server waiting for its sign-in when the reconnect with the token fails', async () => {
  const { session, logged } = await signingIn();
  expect(session.awaiting?.()).toEqual([RESOURCE]);

  sdk.reconnect = async () => { throw new Error('the server refused the connection'); };
  await expect(session.authenticated?.(RESOURCE, 'first', SERVER)).resolves.toBe(false);

  expect(header()).toBe('Bearer first');
  expect(session.awaiting?.()).toEqual([RESOURCE]);
  expect(logged.some((line) => line.includes('docs') && line.includes('the server refused the connection'))).toBe(true);

  // A second token is still taken, because the server still waits.
  sdk.reconnect = async () => {};
  await expect(session.authenticated?.(RESOURCE, 'second', SERVER)).resolves.toBe(true);
  expect(header()).toBe('Bearer second');
  await session.close();
});

it('renews the token of a server already signed in, when the token names it', async () => {
  const { session } = await signingIn();
  // The CLI connects the server on the reconnect with the first token.
  sdk.mcp = [{ name: 'docs', status: 'connected' }];
  await expect(session.authenticated?.(RESOURCE, 'first', SERVER)).resolves.toBe(true);
  expect(session.awaiting?.()).toEqual([]);

  await expect(session.authenticated?.(RESOURCE, 'renewed', SERVER)).resolves.toBe(true);
  expect(header()).toBe('Bearer renewed');
  expect(sdk.reconnected).toEqual(['docs', 'docs']);
  // A token that names no server goes to a server that waits, and none does.
  await expect(session.authenticated?.(RESOURCE, 'unnamed')).resolves.toBe(false);
  expect(header()).toBe('Bearer renewed');
  await session.close();
});

/** The server's state as the session last drew it. */
const stateOf = (session: Session): Bag | undefined => ((session.sessionState().customizations ?? []) as Bag[])
  .find((one) => one.id === SERVER)?.state as Bag | undefined;

it('draws an expired token as the server asking again, until a token signs it in', async () => {
  const { session } = await signingIn();
  sdk.mcp = [{ name: 'docs', status: 'connected' }];
  await expect(session.authenticated?.(RESOURCE, 'first', SERVER)).resolves.toBe(true);
  expect(stateOf(session)).toEqual({ kind: 'ready' });

  // Not the server's resource, so not its token.
  await expect(session.expired?.('https://other.example.com/', SERVER)).resolves.toBe(false);
  await expect(session.expired?.(RESOURCE, SERVER)).resolves.toBe(true);
  expect(header()).toBeUndefined();
  expect(session.awaiting?.()).toEqual([RESOURCE]);
  expect(stateOf(session)).toMatchObject({ kind: 'authRequired', reason: 'expired', resource: { resource: RESOURCE } });

  await expect(session.authenticated?.(RESOURCE, 'again', SERVER)).resolves.toBe(true);
  expect(header()).toBe('Bearer again');
  expect(stateOf(session)).toEqual({ kind: 'ready' });
  await session.close();
});
