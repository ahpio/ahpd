import { WAIT_MS } from '../../../tools/wait.ts';
import { describe, expect, it } from 'vitest';
import { createSpawn } from '../src/host/spawn.js';
import { GITHUB_MCP_SERVER_NAME } from '../src/host/githubmcp.js';
import { mcpServerCustomization } from '../src/tools/mcpserver.js';
import { memorySessions } from '../src/sessions/sessions.js';
import { uriOf } from '../src/resources/fileuri.js';
import { createHost, defaultChatOf, echo, hello, machine, peer, settle } from './support/host.js';
import { WORK } from './support/work.js';
import type { Agent, Bag, ConfiguredMcpServer, HostOptions, Session, Start } from '@ahpd/sdk';
import type { HostContext } from '../src/host/context.js';

/*
 * The MCP servers a session would be handed, listed before it runs.
 *
 * A session restored after a restart has no backend report, so the host lists
 * the servers a start hands over - GitHub's, its own, its client plugins' - as
 * `stopped`, under the id the backend will report each by. The backend's own
 * report replaces them once the session runs.
 */

const ROOT = 'ahp-root://';
const LIVE = 'ahp-session:/live';
const files: ConfiguredMcpServer = { type: 'stdio', command: 'mcp-files' };

/** Where the backend below publishes a server, by name. */
const at = (name: string): string => `echo-internal:/mcp/${encodeURIComponent(name)}`;

/** The id the backend below reports a server under. */
const idOf = (name: string): string => String(mcpServerCustomization(at(name), name, {}).id);

/**
 * The echo backend listing a stored session `live`, and reporting each server
 * it is handed as `ready` once it runs.
 */
const backend = (starts: Start[] = []): Agent => {
  const base = echo({ path: WORK, pace: 0 });
  return {
    ...base,
    mcpServerUri: at,
    list: async () => [{
      id: 'live',
      title: 'Earlier',
      createdAt: '2026-12-27T00:00:00.000Z',
      modifiedAt: '2026-12-27T00:00:00.000Z',
      workingDirectories: [uriOf(WORK)],
    }],
    transcript: async () => [],
    create: (start: Start) => {
      starts.push(start);
      const made = base.create(start) as Session;
      const listed = (): Bag[] => [
        ...made.customizations(),
        ...Object.keys(start.mcpServers ?? {}).map((name) => mcpServerCustomization(at(name), name, { kind: 'ready' })),
      ];
      return { ...made, customizations: listed, sessionState: () => ({ ...made.sessionState(), customizations: listed() }) };
    },
  };
};

type Client = ReturnType<ReturnType<typeof createHost>['accept']>;

/** A host restarted over a store that holds `live`, and a client of it. */
const restarted = async (over: Partial<HostOptions> = {}, config: Record<string, unknown> = {}): Promise<{ host: ReturnType<typeof createHost>; client: Client }> => {
  const host = createHost({ path: WORK, agents: [backend()], sessions: memorySessions(), ...machine(), ...over });
  const p = peer();
  p.request = async () => ({ trusted: true });
  const client = host.accept(p);
  await client.handle(hello(['0.9.0'], { initialSubscriptions: [ROOT] }));
  if (Object.keys(config).length > 0) {
    await client.handle({ method: 'dispatchAction', params: { channel: ROOT, action: { type: 'root/configChanged', config } } });
  }
  await settle();
  return { host, client };
};

/** The MCP servers a fresh client of `host` reads on the session, by name. */
const servers = async (host: ReturnType<typeof createHost>): Promise<Bag[]> => {
  const reader = host.accept(peer());
  await reader.handle(hello(['0.9.0']));
  const answer = await reader.handle({ method: 'subscribe', params: { channel: LIVE } }) as { snapshot: { state: { customizations?: Bag[] } } };
  return (answer.snapshot.state.customizations ?? []).filter((one) => one.type === 'mcpServer');
};

/** Wait until `check` holds, or give up. */
const until = async (check: () => Promise<boolean>): Promise<void> => {
  const end = Date.now() + WAIT_MS;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((done) => { setTimeout(done, 5); });
  }
  throw new Error(`still waiting after ${WAIT_MS} ms`);
};

describe('a restored session that has not run', () => {
  it('lists GitHub\'s server and the host\'s own as stopped, under the ids its backend reports', async () => {
    const { host } = await restarted({ mcpServers: { files } });
    const listed = await servers(host);
    expect(listed.map((one) => one.name)).toEqual(['files', GITHUB_MCP_SERVER_NAME]);
    expect(listed.map((one) => one.id)).toEqual([idOf('files'), idOf(GITHUB_MCP_SERVER_NAME)]);
    expect(listed.every((one) => (one.state as Bag).kind === 'stopped')).toBe(true);
    await host.close();
  });

  it('lists no GitHub server while githubMcpServerEnabled is false', async () => {
    const { host } = await restarted({ mcpServers: { files } }, { githubMcpServerEnabled: false });
    expect((await servers(host)).map((one) => one.name)).toEqual(['files']);
    await host.close();
  });

  it('lists the servers the agent\'s record narrows the host\'s to', async () => {
    const { host } = await restarted({ mcpServers: { files }, agentMcpServers: () => ['files'] });
    expect((await servers(host)).map((one) => one.name)).toEqual(['files']);
    await host.close();
  });

  it('lists none for a backend that names no URI for its servers', async () => {
    const { mcpServerUri: _none, ...plain } = backend();
    const { host } = await restarted({ agents: [plain], mcpServers: { files } });
    expect(await servers(host)).toEqual([]);
    await host.close();
  });

  it('takes its backend\'s report once it runs, each server once', async () => {
    const { host, client } = await restarted({ mcpServers: { files } });
    const chat = await defaultChatOf(client, LIVE);
    await client.handle({
      method: 'dispatchAction',
      params: { channel: chat, action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { origin: { kind: 'user' }, text: 'hi' } } },
    });
    expect((await servers(host)).map((one) => (one.state as Bag).kind)).toEqual(['stopped', 'stopped']);
    await until(async () => (await servers(host)).filter((one) => (one.state as Bag).kind === 'ready').length === 2);
    const listed = await servers(host);
    expect(listed.map((one) => one.id)).toEqual([idOf('files'), idOf(GITHUB_MCP_SERVER_NAME)]);
    await host.close();
  });

  it('keeps a switch made before the run on the server the backend reports', async () => {
    const { host, client } = await restarted({ mcpServers: { files } });
    await client.handle({ method: 'subscribe', params: { channel: LIVE } });
    // The switch names the row the client reads before the run.
    expect((await servers(host)).find((one) => one.name === 'files')?.id).toBe(idOf('files'));
    await client.handle({
      method: 'dispatchAction',
      params: { channel: LIVE, action: { type: 'session/customizationToggled', id: idOf('files'), enablement: [{ kind: 'session', enabled: false }] } },
    });
    await until(async () => (await servers(host)).some((one) => one.name === 'files' && (one.state as Bag).kind === 'ready'));
    const listed = await servers(host);
    expect(listed.map((one) => one.id)).toEqual([idOf('files'), idOf(GITHUB_MCP_SERVER_NAME)]);
    expect(listed.find((one) => one.name === 'files')?.enablement).toEqual([{ kind: 'session', enabled: false }]);
    await host.close();
  });
});

describe('unstartedMcpServers', () => {
  /** The spawn parts over a context holding only what the listing reads. */
  const spawned = (over: Partial<HostContext> = {}): ReturnType<typeof createSpawn> => createSpawn({
    options: { path: WORK, agents: [], mcpServers: { files } },
    sessions: new Map(),
    owners: new Map([[LIVE, agent]]),
    bareSessions: new Set<string>(),
    rootConfig: {},
    mcpFor: (_uri: string, root: Record<string, unknown>) => root,
    leadOf: () => undefined,
    kept: { config: () => undefined },
    ...over,
  } as unknown as HostContext);
  const agent = backend();

  it('lists none for a bare session', () => {
    expect(spawned({ bareSessions: new Set([LIVE]) }).unstartedMcpServers(LIVE, [])).toEqual([]);
  });

  it('lists none for a session that runs nested in a machine', () => {
    const inBox = spawned({ kept: { config: () => ({ computer: 'computer://box' }) } } as unknown as Partial<HostContext>);
    expect(inBox.unstartedMcpServers(LIVE, []).map((one) => one.name)).toEqual(['files', GITHUB_MCP_SERVER_NAME]);
    const nested = spawned({
      kept: { config: () => ({ computer: 'computer://box' }) },
      owners: new Map([[LIVE, { ...agent, runsNested: true }]]),
    } as unknown as Partial<HostContext>);
    expect(nested.unstartedMcpServers(LIVE, [])).toEqual([]);
  });

  it('lists none once the session\'s backend runs', () => {
    const held = new Map([[LIVE, { agent, config: {}, chats: new Map(), defaultChat: 'chat' }]]);
    const running = spawned({ sessions: held, leadOf: () => ({}) } as unknown as Partial<HostContext>);
    expect(running.unstartedMcpServers(LIVE, [])).toEqual([]);
  });

  it('leaves out a server the backend reports already, and one a client switched off', () => {
    const reported = [mcpServerCustomization('file:///repo/.mcp.json', 'files', { kind: 'stopped' })];
    expect(spawned().unstartedMcpServers(LIVE, reported).map((one) => one.name)).toEqual([GITHUB_MCP_SERVER_NAME]);
    // `mcpFor` is where a client's switched-off plugin server is left out.
    const plugin = spawned({ mcpFor: (_uri: string, root: Record<string, unknown>) => ({ ...root, docs: files }) } as unknown as Partial<HostContext>);
    expect(plugin.unstartedMcpServers(LIVE, []).map((one) => one.name)).toEqual(['files', GITHUB_MCP_SERVER_NAME, 'docs']);
  });
});
