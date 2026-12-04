import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingMessage, Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { Bag, Emit, Session, Start } from '@ahpd/sdk';
import { DEFAULT_CLIENT_TOOL_TIMEOUT_MS } from '../../sdk/src/tools/clientcalls.js';
import { toolServers } from '../../sdk/src/tools/server.js';
import type { ToolsServers } from '../../sdk/src/tools/server.js';
import { GITHUB_MCP_SERVER_NAME, githubMcpServerOf } from '../../sdk/src/host/githubmcp.js';
import { acpAgent } from '../src/index.js';
import { WAIT_MS } from '../../../tools/wait.ts';
import { clearFolderSoon } from '../../../tools/holders.ts';

/*
 * GitHub's MCP server, through the host's pass-through, as an ACP agent is
 * handed it.
 *
 * The upstream is a fake that answers as GitHub's server does: a request with
 * no token is 401 with a `WWW-Authenticate` naming its protected resource
 * metadata, and one with a bearer is 200. `githubMcpServerUrl` points the
 * host's entry at it, so no case reaches GitHub. This test plays the agent: it
 * calls the URL and token the session handed it.
 * https://api.githubcopilot.com/.well-known/oauth-protected-resource/mcp/
 */

const FIXTURE = fileURLToPath(new URL('./fixtures/acp-server.mjs', import.meta.url));
const ROW = `acp-internal:/mcp/${GITHUB_MCP_SERVER_NAME}#mcp=${GITHUB_MCP_SERVER_NAME}`;

const made: string[] = [];
const started: Session[] = [];
let upstream: Server;
let at: string;
let seen: Record<string, string | undefined>[];
let servers: ToolsServers;

beforeEach(async () => {
  seen = [];
  upstream = createServer((request: IncomingMessage, response) => {
    const base = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
    if (request.url === '/.well-known/oauth-protected-resource/mcp/') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({
        resource: at,
        authorization_servers: ['https://github.com/login/oauth'],
        scopes_supported: ['repo', 'read:org'],
        resource_name: 'GitHub MCP Server',
      }));
      return;
    }
    request.resume();
    request.on('end', () => {
      seen.push({
        authorization: request.headers.authorization,
        features: request.headers['x-mcp-features'] as string | undefined,
        tools: request.headers['x-mcp-tools'] as string | undefined,
      });
      if (request.headers.authorization === undefined) {
        // GitHub's own words, checked 2026-12-04.
        response.writeHead(401, {
          'www-authenticate': `Bearer error="invalid_request", error_description="No access token was provided in this request", resource_metadata="${base}/.well-known/oauth-protected-resource/mcp/"`,
        });
        response.end();
        return;
      }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end('{"jsonrpc":"2.0","id":1,"result":{"tools":[]}}');
    });
  });
  await new Promise<void>((resolve) => { upstream.listen(0, '127.0.0.1', resolve); });
  at = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}/mcp/`;
  servers = toolServers({ origin: () => 'http://127.0.0.1:4242' });
});

afterEach(async () => {
  for (const session of started.splice(0)) session.close();
  upstream.closeAllConnections();
  await new Promise<void>((resolve) => { upstream.close(() => { resolve(); }); });
  for (const path of made.splice(0)) await clearFolderSoon(path);
});

const until = async (check: () => boolean, ms = WAIT_MS): Promise<void> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((resolve) => { setTimeout(resolve, 1); });
  }
  throw new Error(`still waiting after ${ms} ms`);
};

const requests = (log: string): { method?: string; params?: Record<string, unknown> }[] => {
  try {
    return readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line) as { method?: string; params?: Record<string, unknown> });
  }
  catch {
    return [];
  }
};

/** A session over the fixture, handed the host's GitHub entry, moved to the fake. */
async function talking(id: string) {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-acp-github-'));
  made.push(dir);
  const log = join(dir, 'requests.jsonl');
  const actions: Bag[] = [];
  const lines: string[] = [];
  const emit: Emit = (_channel, action) => { actions.push(action); };
  const agent = acpAgent({ command: process.execPath, args: [FIXTURE], env: { ACP_LOG: log }, provider: 'acp', hostTools: false, log: (line) => { lines.push(line); } });
  const github = githubMcpServerOf({ githubMcpServerUrl: at }, () => true);
  const start: Start = {
    uri: `ahp-session:/${id}`,
    chatUri: `ahp-chat:/${id}`,
    settings: {},
    schema: () => ({ type: 'object', properties: {} }),
    emit,
    clientToolTimeoutMs: DEFAULT_CLIENT_TOOL_TIMEOUT_MS,
    trusted: () => true,
    mcpServers: { [GITHUB_MCP_SERVER_NAME]: github! },
    proxyServer: (upstreamServer) => servers.openProxy(upstreamServer),
  };
  const session = await agent.create(start);
  started.push(session);
  const ended = () => actions.filter((one) => one.type === 'chat/turnComplete' || one.type === 'chat/turnCancelled' || one.type === 'chat/error').length;
  session.sendMessage('t1', 'hi');
  await until(() => ended() > 0);
  const handed = (requests(log).find((one) => one.method === 'session/new')?.params?.['mcpServers'] as Bag[])[0] as { name: string; url: string; headers: { name: string; value: string }[] };
  /** One request from the agent, to the URL and with the token it was handed. */
  const call = async (): Promise<number | undefined> => (await servers.request(new Request(handed.url, {
    method: 'POST',
    headers: { authorization: handed.headers[0]!.value, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}',
  })))?.status;
  const row = (): Bag | undefined => session.customizations().find((one) => one.id === ROW);
  return { session, handed, call, row, lines, actions };
}

it('draws the server as needing a sign-in from GitHub\'s challenge, and its owner\'s token signs it in', async () => {
  const { session, handed, call, row, lines, actions } = await talking('github');
  // The agent is handed the pass-through, named as the host names the server.
  expect(handed.name).toBe(GITHUB_MCP_SERVER_NAME);
  expect(handed.url).toMatch(/^http:\/\/127\.0\.0\.1:4242\/ahp-mcp\//u);

  expect(await call()).toBe(401);
  await until(() => (row()?.state as Bag | undefined)?.kind === 'authRequired');
  expect(row()?.state).toMatchObject({
    kind: 'authRequired',
    reason: 'required',
    resource: { resource: at, authorization_servers: ['https://github.com/login/oauth'] },
  });
  // VS Code's two headers reach the server, and no token was sent.
  expect(seen.at(-1)).toEqual({
    authorization: undefined,
    features: 'remote_mcp_ui_apps,mcp_apps_disable_form_deferral',
    tools: 'get_file_contents,search_code,get_copilot_space,list_copilot_spaces,web_search,search_users',
  });

  expect(await session.authenticated?.(at, 'gho_acp_secret', ROW)).toBe(true);
  expect(row()?.state).toEqual({ kind: 'ready' });
  expect(await call()).toBe(200);
  expect(seen.at(-1)?.authorization).toBe('Bearer gho_acp_secret');

  // The token is in no line the backend logged, no action it said, and not in
  // what the agent was handed.
  expect(lines.filter((line) => line.includes('gho_acp_secret'))).toEqual([]);
  expect(JSON.stringify(actions)).not.toContain('gho_acp_secret');
  expect(JSON.stringify(handed)).not.toContain('gho_acp_secret');
});

it('takes no token that names no server', async () => {
  const { session, call } = await talking('untargeted');
  expect(await session.authenticated?.(at, 'gho_untargeted')).toBe(false);
  expect(await call()).toBe(401);
  expect(seen.every((one) => one.authorization === undefined)).toBe(true);
});
