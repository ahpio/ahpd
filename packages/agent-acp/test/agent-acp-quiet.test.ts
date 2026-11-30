import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it } from 'vitest';
import { DEFAULT_CLIENT_TOOL_TIMEOUT_MS } from '../../sdk/src/tools/clientcalls.js';
import type { Agent, Bag, Session, Start } from '@ahpd/sdk';
import { acpAgent } from '../src/index.js';
import type { AcpOptions } from '../src/types.js';
import { clearFolder } from '../../../tools/holders.ts';

/*
 * A server that stops talking.
 *
 * ACP sets no time limit on a call, so a server that is alive and silent held
 * its turn for as long as it lived. Each wait is bounded by the server's
 * silence: an opening call and a prompt before its first output by
 * `openingQuietMs`, and a prompt that has answered by `promptQuietMs`.
 */

const FIXTURE = fileURLToPath(new URL('./fixtures/acp-server.mjs', import.meta.url));

const made: string[] = [];
const started: Session[] = [];

afterEach(() => {
  for (const session of started.splice(0)) session.close();
  for (const path of made.splice(0)) clearFolder(path);
});

/** The backend, on the fixture with `flags`, with the bounds a case sets. */
function backend(flags: string[], bounds: Partial<AcpOptions>): Agent {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-acp-quiet-'));
  made.push(dir);
  return acpAgent({ command: process.execPath, args: [FIXTURE, ...flags], env: { ACP_LOG: join(dir, 'requests.jsonl') }, provider: 'acp', ...bounds });
}

/** A session, and every action it emitted. */
async function start(agent: Agent, id: string): Promise<{ session: Session; actions: Bag[] }> {
  const actions: Bag[] = [];
  const opening: Start = {
    uri: `ahp-session:/${id}`,
    chatUri: `ahp-chat:/${id}`,
    settings: {},
    schema: () => ({ type: 'object', properties: {} }),
    emit: (_channel, action) => { actions.push(action as Bag); },
    clientToolTimeoutMs: DEFAULT_CLIENT_TOOL_TIMEOUT_MS,
    trusted: () => true,
  };
  const session = await agent.create(opening);
  started.push(session);
  return { session, actions };
}

/** The reason the turn failed with, once it has, within `ms`. */
const failure = async (actions: Bag[], ms: number): Promise<string | undefined> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const failed = actions.find((one) => one.type === 'chat/error');
    if (failed !== undefined) return JSON.stringify(failed);
    await new Promise((resolve) => { setTimeout(resolve, 10); });
  }
  return undefined;
};

it('fails a turn whose server never answers initialize, and names the call', async () => {
  const { session, actions } = await start(backend(['--silent=initialize'], { openingQuietMs: 300 }), 'quiet-init');
  session.sendMessage('t1', 'hello');
  expect(await failure(actions, 5_000)).toMatch(/acp: initialize had no word from the server for \d+ ms, past its bound of 300 ms/);
});

/*
 * The bound of a case whose silent call comes after others: `initialize`, and
 * `session/new` before a prompt, must answer inside it first. One answer of
 * `initialize` took 301 ms on a busy Windows runner.
 */
const AFTER_OPENING_MS = 2_000;

it('fails a turn whose server never answers session/new', async () => {
  const { session, actions } = await start(backend(['--silent=session/new'], { openingQuietMs: AFTER_OPENING_MS }), 'quiet-new');
  session.sendMessage('t1', 'hello');
  expect(await failure(actions, 5_000)).toContain('acp: session/new had no word from the server');
});

it('fails a prompt that says nothing at the opening bound', async () => {
  const { session, actions } = await start(backend(['--silent=session/prompt'], { openingQuietMs: AFTER_OPENING_MS }), 'quiet-prompt');
  session.sendMessage('t1', 'hello');
  expect(await failure(actions, 5_000)).toContain('acp: the prompt had no word from the server');
});

it('gives a prompt that has answered the longer bound', { timeout: 20_000 }, async () => {
  // Wide margins, so a slow runner that is late with the first chunk does not read as silence.
  const { session, actions } = await start(backend(['--silent=session/prompt', '--silent-after-chunk'], { openingQuietMs: 1_000, promptQuietMs: 4_000 }), 'quiet-answered');
  const sent = Date.now();
  session.sendMessage('t1', 'hello');
  expect(await failure(actions, 2_500)).toBeUndefined();
  expect(await failure(actions, 10_000)).toContain('acp: the prompt had no word from the server');
  expect(Date.now() - sent).toBeGreaterThanOrEqual(3_900);
});

it('waits for ever where a bound is zero', async () => {
  // A prompt, because a session waits for its opening to be made at all.
  const { session, actions } = await start(backend(['--silent=session/prompt'], { openingQuietMs: 0 }), 'quiet-zero');
  session.sendMessage('t1', 'hello');
  expect(await failure(actions, 800)).toBeUndefined();
});

it('ends a stopped turn as cancelled after the grace, when the server never answers the stop', async () => {
  const { session, actions } = await start(backend(['--silent=session/prompt'], { openingQuietMs: 0, stopGraceMs: 300 }), 'stop-grace');
  session.sendMessage('t1', 'hello');
  // The prompt is out once the server took the session, which is what the stop is about.
  await new Promise((resolve) => { setTimeout(resolve, 500); });
  const stopped = Date.now();
  void session.abort();
  const end = Date.now() + 5_000;
  while (Date.now() < end && !actions.some((one) => one.type === 'chat/turnCancelled')) await new Promise((resolve) => { setTimeout(resolve, 10); });

  expect(actions.some((one) => one.type === 'chat/turnCancelled')).toBe(true);
  expect(actions.some((one) => one.type === 'chat/error')).toBe(false);
  expect(Date.now() - stopped).toBeGreaterThanOrEqual(250);
});

/** Whether the server wrote `said` to the log at `log`, within `ms`. */
const logged = async (log: string, said: string, ms: number): Promise<boolean> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (existsSync(log) && readFileSync(log, 'utf8').split('\n').some((line) => line.includes(`"said":"${said}"`))) return true;
    await new Promise((resolve) => { setTimeout(resolve, 10); });
  }
  return false;
};

it('opens no turn for what a server says after the grace let it go', async () => {
  const agent = backend(['--silent=session/prompt', '--says-on-close'], { openingQuietMs: 0, stopGraceMs: 300 });
  const log = join(made.at(-1) ?? '', 'requests.jsonl');
  const { session, actions } = await start(agent, 'stop-late');
  session.sendMessage('t1', 'hello');
  await new Promise((resolve) => { setTimeout(resolve, 500); });
  void session.abort();
  const end = Date.now() + 5_000;
  while (Date.now() < end && !actions.some((one) => one.type === 'chat/turnCancelled')) await new Promise((resolve) => { setTimeout(resolve, 10); });
  expect(actions.some((one) => one.type === 'chat/turnCancelled')).toBe(true);

  // The server said its last chunk as it closed, and the session read it as nobody's.
  expect(await logged(log, 'on close', 5_000)).toBe(true);
  await new Promise((resolve) => { setTimeout(resolve, 300); });
  expect(actions.some((one) => one.type === 'chat/turnStarted')).toBe(false);
  expect(session.status()).toBe(1);
});

it('ends a turn stopped during its opening as cancelled after the grace, not the opening\'s bound', { timeout: 15_000 }, async () => {
  const said: string[] = [];
  // The session's creation waits out the opening's bound first, on a server it opens as well.
  const { session, actions } = await start(backend(['--silent=initialize'], { openingQuietMs: 3_000, stopGraceMs: 300, log: (line) => { said.push(line); } }), 'stop-opening');
  session.sendMessage('t1', 'hello');
  await new Promise((resolve) => { setTimeout(resolve, 300); });
  const stopped = Date.now();
  void session.abort();
  const end = Date.now() + 5_000;
  while (Date.now() < end && !actions.some((one) => one.type === 'chat/turnCancelled')) await new Promise((resolve) => { setTimeout(resolve, 10); });

  expect(actions.find((one) => one.type === 'chat/turnCancelled')?.turnId).toBe('t1');
  expect(actions.some((one) => one.type === 'chat/error')).toBe(false);
  expect(Date.now() - stopped).toBeGreaterThanOrEqual(250);
  expect(said).toContain('acp: turn t1 ended as cancelled: the server did not answer the stop within 300 ms');
});
