import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { toolServers } from '../src/tools/server.js';
import type { McpTrafficLine, ToolsServers, UpstreamRefusal } from '../src/tools/server.js';

/*
 * The pass-through a backend is handed in place of an upstream MCP server. The
 * agent holds this endpoint's URL and token; the upstream's token stays with
 * the host and is read on every request.
 *
 * The upstream here is a real HTTP server on loopback, and the endpoint is
 * asked through `request`, as the daemon's listener asks it.
 */

interface Seen {
  method: string;
  url: string;
  headers: IncomingMessage['headers'];
  body: string;
}

let upstream: Server;
let at: string;
let seen: Seen[];
/** What the upstream answers next; a test sets it. */
let answer: (request: IncomingMessage, response: ServerResponse) => void;
let servers: ToolsServers;

beforeEach(async () => {
  seen = [];
  answer = (_request, response) => {
    response.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 'up-1', 'set-cookie': 'up=1' });
    response.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: {} }));
  };
  upstream = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk: Buffer) => { body += chunk.toString('utf8'); });
    request.on('end', () => {
      seen.push({ method: request.method ?? '', url: request.url ?? '', headers: request.headers, body });
      answer(request, response);
    });
  });
  await new Promise<void>((resolve) => { upstream.listen(0, '127.0.0.1', resolve); });
  at = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}/mcp`;
  servers = toolServers({ origin: () => 'http://127.0.0.1:4242' });
});

afterEach(async () => {
  vi.restoreAllMocks();
  upstream.closeAllConnections();
  await new Promise<void>((resolve) => { upstream.close(() => { resolve(); }); });
});

/** A request to an endpoint, as an agent sends one. */
const asked = (url: string, token: string, init: RequestInit = {}): Promise<Response | undefined> => servers.request(new Request(url, {
  method: 'POST',
  ...init,
  headers: { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream', 'content-type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
  ...(init.method === 'GET' ? {} : { body: init.body ?? JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) }),
}));

/** Read a body to its end, which is where an errored one rejects. */
const readAll = async (body: ReadableStream<Uint8Array>): Promise<void> => {
  const reader = body.getReader();
  for (;;) {
    const part = await reader.read();
    if (part.done) return;
  }
};

/** Read a body as text, to its end. */
const textOf = async (body: ReadableStream<Uint8Array>): Promise<string> => {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let all = '';
  for (let part = await reader.read(); !part.done; part = await reader.read()) all += decoder.decode(part.value);
  return all;
};

/**
 * The signal the proxy hands the upstream `fetch`.
 *
 * Closing an endpoint aborts the calls still in flight, so a call that ended
 * leaves its own signal un-aborted even after the endpoint closes.
 */
const fetchSignal = (): (() => AbortSignal | undefined) => {
  let held: AbortSignal | undefined;
  const real = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation((input: string | URL | Request, init?: RequestInit) => {
    if (init?.signal !== undefined && init.signal !== null) held = init.signal;
    return real(input, init);
  });
  return () => held;
};

it('sends the token the host holds now, so a renewal applies on the next request with no reconnect', async () => {
  let token = 'first';
  const endpoint = servers.openProxy({ url: at, tokenNow: () => token });
  if (endpoint === undefined) throw new Error('no endpoint');

  expect((await asked(endpoint.url, endpoint.token))?.status).toBe(200);
  token = 'renewed';
  expect((await asked(endpoint.url, endpoint.token))?.status).toBe(200);

  expect(seen.map((one) => one.headers.authorization)).toEqual(['Bearer first', 'Bearer renewed']);
  // The endpoint's own token never goes upstream.
  expect(JSON.stringify(seen)).not.toContain(endpoint.token);
});

it('passes an SSE stream through as it arrives', async () => {
  let more: (() => void) | undefined;
  answer = (_request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream', 'mcp-session-id': 'up-1' });
    response.write('event: message\ndata: {"n":1}\n\n');
    more = () => { response.end('event: message\ndata: {"n":2}\n\n'); };
  };
  const endpoint = servers.openProxy({ url: at, tokenNow: () => 't' });
  if (endpoint === undefined) throw new Error('no endpoint');

  const response = await asked(endpoint.url, endpoint.token, { method: 'GET', headers: { accept: 'text/event-stream', 'mcp-session-id': 'up-1' } });
  expect(response?.headers.get('content-type')).toBe('text/event-stream');
  expect(response?.headers.get('mcp-session-id')).toBe('up-1');
  const reader = response!.body!.getReader();
  const decoder = new TextDecoder();
  // The first event arrives while the upstream still holds the stream open.
  expect(decoder.decode((await reader.read()).value)).toContain('"n":1');
  more?.();
  let rest = '';
  for (let part = await reader.read(); !part.done; part = await reader.read()) rest += decoder.decode(part.value);
  expect(rest).toContain('"n":2');
  expect(seen[0]?.method).toBe('GET');
  expect(seen[0]?.headers['mcp-session-id']).toBe('up-1');
});

it('says a 401, and a 403 with the scope it named, and keeps the upstream\'s challenge from the agent', async () => {
  const refusals: UpstreamRefusal[] = [];
  const endpoint = servers.openProxy({ url: at, tokenNow: () => 't', refused: (one) => { refusals.push(one); } });
  if (endpoint === undefined) throw new Error('no endpoint');

  answer = (_request, response) => {
    response.writeHead(401, { 'www-authenticate': 'Bearer resource_metadata="https://up.example/.well-known/oauth-protected-resource"' });
    response.end();
  };
  const unauthorized = await asked(endpoint.url, endpoint.token);
  answer = (_request, response) => {
    response.writeHead(403, { 'www-authenticate': 'Bearer error="insufficient_scope", scope="tickets:write"' });
    response.end();
  };
  const forbidden = await asked(endpoint.url, endpoint.token);

  expect([unauthorized?.status, forbidden?.status]).toEqual([401, 403]);
  expect(refusals).toEqual([
    { status: 401, metadataUrl: 'https://up.example/.well-known/oauth-protected-resource' },
    { status: 403, scope: 'tickets:write' },
  ]);
  expect(unauthorized?.headers.get('www-authenticate')).toBeNull();
});

it('refuses a wrong endpoint token with 401 and sends nothing upstream', async () => {
  const endpoint = servers.openProxy({ url: at, tokenNow: () => 't' });
  if (endpoint === undefined) throw new Error('no endpoint');

  expect((await asked(endpoint.url, 'not-the-token'))?.status).toBe(401);
  expect(seen).toEqual([]);
});

it('forwards only the allow-listed headers, sends the configured ones, and the upstream it opened with', async () => {
  const endpoint = servers.openProxy({ url: at, headers: { 'x-tenant': 'acme', authorization: 'Bearer configured' } });
  if (endpoint === undefined) throw new Error('no endpoint');

  const response = await servers.request(new Request(`${endpoint.url}/tools/../../admin?to=http://evil.example`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${endpoint.token}`, cookie: 'daemon=secret', 'x-forwarded-for': '1.2.3.4',
      'mcp-session-id': 'up-1', 'mcp-protocol-version': '2025-06-18', 'content-type': 'application/json',
    },
    body: '{}',
  }));

  // A path past the endpoint's own is never joined onto the upstream: it is no endpoint at all.
  expect(response?.status).toBe(404);
  expect(seen).toEqual([]);

  await asked(endpoint.url, endpoint.token, { headers: { cookie: 'daemon=secret', 'x-forwarded-for': '1.2.3.4', 'mcp-session-id': 'up-1' } });
  const headers = seen[0]?.headers ?? {};
  expect(seen[0]?.url).toBe('/mcp');
  // With no token held, the configured Authorization is the one sent.
  expect(headers.authorization).toBe('Bearer configured');
  expect(headers['x-tenant']).toBe('acme');
  expect(headers['mcp-session-id']).toBe('up-1');
  expect(headers.cookie).toBeUndefined();
  expect(headers['x-forwarded-for']).toBeUndefined();
  expect(headers.host).toBe(new URL(at).host);
});

it('refuses a redirect rather than follow it', async () => {
  answer = (_request, response) => {
    response.writeHead(307, { location: 'http://evil.example/mcp' });
    response.end();
  };
  const endpoint = servers.openProxy({ url: at, tokenNow: () => 't' });
  if (endpoint === undefined) throw new Error('no endpoint');

  const response = await asked(endpoint.url, endpoint.token);
  expect(response?.status).toBe(502);
  expect(seen).toHaveLength(1);
});

it('answers 404 once closed, and ends a stream that was open', async () => {
  answer = (_request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.write('event: message\ndata: {}\n\n');
  };
  const endpoint = servers.openProxy({ url: at, tokenNow: () => 't' });
  if (endpoint === undefined) throw new Error('no endpoint');
  const open = await asked(endpoint.url, endpoint.token, { method: 'GET', headers: { accept: 'text/event-stream' } });
  const reader = open!.body!.getReader();
  await reader.read();

  endpoint.close();
  await expect((async () => { for (let part = await reader.read(); !part.done; part = await reader.read()); })()).rejects.toBeDefined();
  expect((await asked(endpoint.url, endpoint.token))?.status).toBe(404);
});

it('lets go of a call whose answer body errors', async () => {
  const signal = fetchSignal();
  answer = (_request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.write('event: message\ndata: {}\n\n');
    // A connection cut once the first part is out, which the client reads as an error.
    setTimeout(() => { response.socket?.destroy(); }, 20);
  };
  const endpoint = servers.openProxy({ url: at, tokenNow: () => 't' });
  if (endpoint === undefined) throw new Error('no endpoint');

  const response = await asked(endpoint.url, endpoint.token, { method: 'GET', headers: { accept: 'text/event-stream' } });
  await expect(readAll(response!.body!)).rejects.toBeDefined();
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  endpoint.close();

  // Nothing was left for the close to abort.
  expect(signal()?.aborted).toBe(false);
});

it('lets go of a call the caller cancels', async () => {
  const signal = fetchSignal();
  answer = (_request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.write('event: message\ndata: {"n":1}\n\n');
  };
  const endpoint = servers.openProxy({ url: at, tokenNow: () => 't' });
  if (endpoint === undefined) throw new Error('no endpoint');

  const response = await asked(endpoint.url, endpoint.token, { method: 'GET', headers: { accept: 'text/event-stream' } });
  const reader = response!.body!.getReader();
  await reader.read();
  await reader.cancel();
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  endpoint.close();

  // Nothing was left for the close to abort.
  expect(signal()?.aborted).toBe(false);
});

it('aborts an upstream that does not answer, and fails the call as unreachable', async () => {
  const signal = fetchSignal();
  servers = toolServers({ origin: () => 'http://127.0.0.1:4242', timeoutMs: 50 });
  answer = () => undefined;
  const endpoint = servers.openProxy({ url: at, tokenNow: () => 't' });
  if (endpoint === undefined) throw new Error('no endpoint');

  const from = Date.now();
  const response = await asked(endpoint.url, endpoint.token);
  const took = Date.now() - from;

  expect(took).toBeGreaterThanOrEqual(40);
  expect(took).toBeLessThan(2_000);
  expect(response?.status).toBe(502);
  expect(await response?.json()).toEqual({
    jsonrpc: '2.0',
    id: null,
    // With no configured name, the upstream's URL host names it.
    error: { code: -32001, message: `${new URL(at).host} could not be reached` },
  });
  expect(signal()?.aborted).toBe(true);
});

it('names an unreachable upstream by the name its configuration gives it', async () => {
  servers = toolServers({ origin: () => 'http://127.0.0.1:4242', timeoutMs: 50 });
  answer = () => undefined;
  const endpoint = servers.openProxy({ url: at, name: 'github', tokenNow: () => 't' });
  if (endpoint === undefined) throw new Error('no endpoint');

  const response = await asked(endpoint.url, endpoint.token);

  expect(response?.status).toBe(502);
  expect(await response?.json()).toEqual({
    jsonrpc: '2.0',
    id: null,
    error: { code: -32001, message: 'github could not be reached' },
  });
});

it('does not abort a body that streams past the bound, once its headers came', async () => {
  const signal = fetchSignal();
  servers = toolServers({ origin: () => 'http://127.0.0.1:4242', timeoutMs: 50 });
  answer = (_request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.write('event: message\ndata: {"n":1}\n\n');
    // Still streaming well past the bound, which ended at the headers.
    setTimeout(() => { response.end('event: message\ndata: {"n":2}\n\n'); }, 150);
  };
  const endpoint = servers.openProxy({ url: at, tokenNow: () => 't' });
  if (endpoint === undefined) throw new Error('no endpoint');

  const response = await asked(endpoint.url, endpoint.token, { method: 'GET', headers: { accept: 'text/event-stream' } });
  const reader = response!.body!.getReader();
  const decoder = new TextDecoder();
  let all = '';
  for (let part = await reader.read(); !part.done; part = await reader.read()) all += decoder.decode(part.value);

  expect(all).toContain('"n":1');
  expect(all).toContain('"n":2');
  expect(signal()?.aborted).toBe(false);
});

it('answers a JSON body that stalls after its headers with the request\'s own error', async () => {
  servers = toolServers({ origin: () => 'http://127.0.0.1:4242', timeoutMs: 50 });
  answer = (_request, response) => {
    response.writeHead(200, { 'content-type': 'application/json' });
    // The first half of one message, and then silence.
    response.write('{"jsonrpc":"2.0","id":1,');
  };
  const endpoint = servers.openProxy({ url: at, name: 'github', tokenNow: () => 't' });
  if (endpoint === undefined) throw new Error('no endpoint');

  const response = await asked(endpoint.url, endpoint.token);
  const said = await response?.json() as { id: unknown; error: { code: number; message: string } };

  // A whole answer is held, so the stall is answered where it happened, by name.
  expect(response?.status).toBe(200);
  expect(said.id).toBe(1);
  expect(said.error.code).toBe(-32001);
  expect(said.error.message).toBe('github did not answer within 50 ms');
});

it('does not end an event stream that keeps arriving past the bound', async () => {
  servers = toolServers({ origin: () => 'http://127.0.0.1:4242', timeoutMs: 100 });
  answer = (_request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    let n = 0;
    const beat = setInterval(() => {
      n += 1;
      response.write(`event: message\ndata: {"n":${n}}\n\n`);
    }, 50);
    response.on('close', () => { clearInterval(beat); });
    setTimeout(() => { clearInterval(beat); response.end(); }, 280);
  };
  const endpoint = servers.openProxy({ url: at, tokenNow: () => 't' });
  if (endpoint === undefined) throw new Error('no endpoint');

  const response = await asked(endpoint.url, endpoint.token, { headers: { accept: 'text/event-stream' } });
  const all = await textOf(response!.body!);

  // The fourth event arrives at about 200 ms, past a bound of 100 ms that did not restart.
  expect(all).toContain('"n":4');
  expect(all).not.toContain('-32001');
});

it('ends a stream that goes quiet with one error event for the request', async () => {
  servers = toolServers({ origin: () => 'http://127.0.0.1:4242', timeoutMs: 50 });
  answer = (_request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.write('event: message\ndata: {"n":1}\n\n');
  };
  const endpoint = servers.openProxy({ url: at, tokenNow: () => 't' });
  if (endpoint === undefined) throw new Error('no endpoint');

  const response = await asked(endpoint.url, endpoint.token, { headers: { accept: 'text/event-stream' } });
  const all = await textOf(response!.body!);

  expect(all).toContain('"n":1');
  expect(all).toContain('"id":1');
  expect(all).toContain('did not answer');
  // The headers came already, so the refusal is one last event.
  expect(all.split('-32001')).toHaveLength(2);
});

it('leaves a GET stream open past the cap, which only a call is held to', async () => {
  servers = toolServers({ origin: () => 'http://127.0.0.1:4242', timeoutMs: 0, streamMaxMs: 200 });
  answer = (_request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    const beat = setInterval(() => { response.write('event: message\ndata: {"tick":1}\n\n'); }, 50);
    response.on('close', () => { clearInterval(beat); });
  };
  const endpoint = servers.openProxy({ url: at, tokenNow: () => 't' });
  if (endpoint === undefined) throw new Error('no endpoint');

  const response = await asked(endpoint.url, endpoint.token, { method: 'GET', headers: { accept: 'text/event-stream' } });
  const reader = response!.body!.getReader();
  const decoder = new TextDecoder();
  let text = '';
  const until = Date.now() + 600;
  // Three times the cap, and the stream still brings events and no refusal.
  while (Date.now() < until) {
    const part = await reader.read();
    if (part.done) break;
    text += decoder.decode(part.value);
  }
  await reader.cancel();
  expect(text).toContain('"tick":1');
  expect(text).not.toContain('stream maximum');
});

it('ends an event stream that never goes quiet at the cap', async () => {
  servers = toolServers({ origin: () => 'http://127.0.0.1:4242', timeoutMs: 0, streamMaxMs: 300 });
  answer = (_request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    const beat = setInterval(() => { response.write('event: message\ndata: {"tick":1}\n\n'); }, 50);
    response.on('close', () => { clearInterval(beat); });
  };
  const endpoint = servers.openProxy({ url: at, tokenNow: () => 't' });
  if (endpoint === undefined) throw new Error('no endpoint');

  const from = Date.now();
  const response = await asked(endpoint.url, endpoint.token, { headers: { accept: 'text/event-stream' } });
  const all = await textOf(response!.body!);
  const took = Date.now() - from;

  expect(took).toBeGreaterThanOrEqual(250);
  expect(took).toBeLessThan(2_000);
  expect(all).toContain('ran past its 300 ms stream maximum');
  expect(all).toContain('"id":1');
});

it('writes one request and one answer to the server\'s log, and no header', async () => {
  const lines: McpTrafficLine[] = [];
  const endpoint = servers.openProxy({
    url: at,
    tokenNow: () => 'upstream-secret',
    headers: { authorization: 'Bearer configured-secret' },
  }, (line) => { lines.push(line); });
  if (endpoint === undefined) throw new Error('no endpoint');

  const response = await asked(endpoint.url, endpoint.token, {
    headers: { 'mcp-session-id': 'header-secret' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'peek', arguments: { what: 'the turnstile' } },
    }),
  });
  expect(response?.status).toBe(200);

  // The request the agent made, and the one answer the upstream gave.
  expect(lines.map((one) => one.level)).toEqual(['debug', 'trace']);
  expect(lines[0]?.message).toContain('request tools/call');
  expect(lines[0]?.message).toContain('the turnstile');
  expect(lines[1]?.message).toBe('answer 200');

  // A header may carry the token that reaches the upstream, so no line holds one.
  for (const one of lines) {
    expect(one.message).not.toContain('upstream-secret');
    expect(one.message).not.toContain('configured-secret');
    expect(one.message).not.toContain('header-secret');
  }
});

it('writes an answer the upstream failed with as an error, with its status', async () => {
  const lines: McpTrafficLine[] = [];
  answer = (_request, response) => {
    response.writeHead(500, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'upstream broke' } }));
  };
  const endpoint = servers.openProxy({ url: at }, (line) => { lines.push(line); });
  if (endpoint === undefined) throw new Error('no endpoint');

  expect((await asked(endpoint.url, endpoint.token))?.status).toBe(500);
  expect(lines.map((one) => one.level)).toEqual(['debug', 'error']);
  expect(lines[1]?.message).toBe('answer 500');
});

it('writes an upstream that could not be reached as an error', async () => {
  const lines: McpTrafficLine[] = [];
  const closed = createServer();
  await new Promise<void>((resolve) => { closed.listen(0, '127.0.0.1', resolve); });
  const port = (closed.address() as AddressInfo).port;
  await new Promise<void>((resolve) => { closed.close(() => { resolve(); }); });

  const endpoint = servers.openProxy({ url: `http://127.0.0.1:${port}/mcp` }, (line) => { lines.push(line); });
  if (endpoint === undefined) throw new Error('no endpoint');

  expect((await asked(endpoint.url, endpoint.token))?.status).toBe(502);
  expect(lines.map((one) => one.level)).toEqual(['debug', 'error']);
  expect(lines[1]?.message).toContain('could not be reached');
});
