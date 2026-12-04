/*
 * A session in a machine whose profile sets `modelGateway` calls the gateway
 * with its chat's own token, minted by the SDK's table and answered through
 * the same `whose` the daemon wires: the call goes out with the provider's key,
 * is charged to the session's owner, and is refused once the token is dropped.
 * The token never shows in a line the gateway logs or in what it answers.
 */

import { WAIT_MS } from '../../../tools/wait.ts';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { sessionTokens, type ModelUse, type SessionTokens } from '@ahpd/sdk';
import { callerOf } from '../src/proxy/caller.js';
import {
  answerJson, fakeProvider, MARKER, memoryUsage, pause, people, send, serveProxy,
  type FakeProvider, type People, type Served,
} from './fixtures/proxy-harness.js';
import { clearFolder } from '../../../tools/holders.ts';

let folder: string;
let who: People;
const open: Served[] = [];
const fakes: FakeProvider[] = [];

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'ahpd-gateway-session-'));
  who = await people(folder);
});

afterEach(async () => {
  for (const one of open.splice(0)) await one.close();
  for (const one of fakes.splice(0)) await one.close();
  clearFolder(folder);
});

const MESSAGES = '/v1/messages';

/** An Anthropic answer reporting usage. */
const ANSWER = { id: 'm', type: 'message', role: 'assistant', content: [], usage: { input_tokens: 100, output_tokens: 20 } };

/** The records a store holds once `count` arrived, or what it has by the clock. */
const settled = async (usage: { entries: unknown[] }, count: number): Promise<ModelUse[]> => {
  const until = Date.now() + WAIT_MS;
  while (usage.entries.length < count && Date.now() < until) await pause(10);
  await pause(20);
  return usage.entries as ModelUse[];
};

/** The gateway in front of one fake Anthropic, asking `tokens` whose a token is. */
const gateway = async (tokens: SessionTokens) => {
  const remote = await fakeProvider(answerJson(200, ANSWER));
  fakes.push(remote);
  const usage = memoryUsage();
  const served = await serveProxy({
    users: who.users,
    proxy: { models: { 'anthropic/claude-sonnet-5-5': [{ provider: 'anthropic', id: 'claude-sonnet-5-5' }] } },
    providers: [{ id: 'anthropic', adapter: 'anthropic', endpoint: remote.endpoint, accepts: ['anthropic-messages'] }],
    usage: () => usage,
    whose: (token) => tokens.whose(token),
  });
  open.push(served);
  return { served, remote, usage };
};

const call = (served: Served, token: string) => send(served.port, MESSAGES, {
  headers: { 'x-api-key': token, 'anthropic-version': '2023-06-01' },
  body: { model: 'anthropic/claude-sonnet-5-5', max_tokens: 8, messages: [{ role: 'user', content: 'hi' }] },
});

it('takes a session\'s token for its own calls, with the provider\'s key, charged to the session\'s owner', async () => {
  const ana = await who.users.verify(who.ana);
  if (ana === undefined) throw new Error('ana is not verified');
  const tokens = sessionTokens();
  const mine = tokens.mint('ahp-chat:/a', () => ({ session: 'ahp-session:/a', owner: 'user:ana', principal: ana, scope: { team: 'backend', project: 'billing' } }));
  const theirs = tokens.mint('ahp-chat:/b', () => ({ session: 'ahp-session:/b', owner: 'user:bo' }));
  const { served, remote, usage } = await gateway(tokens);

  expect((await call(served, mine)).status).toBe(200);
  const [entry] = await settled(usage, 1);
  expect(entry).toMatchObject({ source: 'gateway', session: 'ahp-session:/a', chat: 'ahp-chat:/a', owner: 'user:ana', team: 'backend', project: 'billing' });
  // The provider was called with this host's key, never with the session's token.
  const sent = remote.received.at(-1);
  expect(sent?.headers['x-api-key']).toBe(MARKER);
  expect(JSON.stringify(sent)).not.toContain(mine);

  // Another session's token is that session's, and charges its own owner.
  expect((await call(served, theirs)).status).toBe(200);
  const [, second] = await settled(usage, 2);
  expect(second).toMatchObject({ session: 'ahp-session:/b', owner: 'user:bo' });
});

it('refuses the token once it is dropped, and once its session is removed, without saying it', async () => {
  const tokens = sessionTokens();
  const one = tokens.mint('ahp-chat:/a', () => ({ session: 'ahp-session:/a', owner: 'user:ana' }));
  const two = tokens.mint('ahp-chat:/b', () => ({ session: 'ahp-session:/b', owner: 'user:ana' }));
  const { served } = await gateway(tokens);
  expect((await call(served, one)).status).toBe(200);

  tokens.drop('ahp-chat:/a', one);
  const refused = await call(served, one);
  expect(refused.status).toBe(401);
  expect(refused.text).not.toContain(one);

  tokens.dropSession('ahp-session:/b');
  const gone = await call(served, two);
  expect(gone.status).toBe(401);
  expect(gone.text).not.toContain(two);
  for (const line of served.log) {
    expect(line).not.toContain(one);
    expect(line).not.toContain(two);
  }
});

it('opens nothing but the gateway: a door without whose takes the token for nobody', async () => {
  const tokens = sessionTokens();
  const token = tokens.mint('ahp-chat:/a', () => ({ session: 'ahp-session:/a', owner: 'user:ana' }));
  const request = new Request('http://127.0.0.1/mcp', { method: 'POST', headers: { authorization: `Bearer ${token}` } });
  // `/mcp` and the API are checked with the directory alone, as `mcpHandler` builds its caller.
  const answer = await callerOf(request, { users: who.users }, 'mcp:call', { scoped: false });
  expect('refusal' in answer && answer.refusal.status).toBe(401);
  expect(JSON.stringify(answer)).not.toContain(token);
  // The gateway's own check, with `whose`, is the one that knows it.
  const known = await callerOf(request, { users: who.users, whose: (presented) => tokens.whose(presented) }, 'gateway:call');
  expect('caller' in known && known.caller.kind).toBe('session');
});
