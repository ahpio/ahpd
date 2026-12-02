import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it } from 'vitest';
import { DEFAULT_CLIENT_TOOL_TIMEOUT_MS } from '../../sdk/src/tools/clientcalls.js';
import type { Agent, Bag, OpenTerminal, OpenedTerminal, Session, Start, StartTerminals } from '@ahpd/sdk';
import { acpAgent } from '../src/index.js';
import { catalogueOf, forgetSession, loadedSession } from '../src/catalog.js';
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

/** The record, on the fixture with `flags`, with the bounds a case sets. */
function optionsFor(flags: string[], bounds: Partial<AcpOptions>): AcpOptions {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-acp-quiet-'));
  made.push(dir);
  return { command: process.execPath, args: [FIXTURE, ...flags], env: { ACP_LOG: join(dir, 'requests.jsonl') }, provider: 'acp', ...bounds };
}

/** The backend, on the fixture with `flags`, with the bounds a case sets. */
function backend(flags: string[], bounds: Partial<AcpOptions>): Agent {
  return acpAgent(optionsFor(flags, bounds));
}

/** A host's shells: the command is run under pipes, and waits as the real one does. */
const shells = (): StartTerminals => {
  let made = 0;
  return {
    open: (asked: OpenTerminal): OpenedTerminal => {
      made += 1;
      const child = spawn(asked.command, asked.args ?? [], { cwd: asked.cwd, env: { ...process.env, ...asked.env } });
      let said = '';
      let exitCode: number | undefined;
      let gone = false;
      child.stdout.on('data', (chunk: Buffer) => { said += chunk.toString(); });
      child.stderr.resume();
      const ended = new Promise<{ exitCode?: number }>((resolve) => {
        const finish = (code?: number): void => {
          if (gone) return;
          gone = true;
          exitCode = code;
          resolve(code === undefined ? {} : { exitCode: code });
        };
        child.on('close', (code) => { finish(code ?? undefined); });
        child.on('error', () => { finish(undefined); });
      });
      return {
        uri: `ahp-terminal:/quiet-${String(made)}`,
        output: () => ({ output: said, ...(exitCode === undefined ? {} : { exitCode }) }),
        waitForExit: () => ended,
        write: () => {},
        resize: () => {},
        kill: () => { child.kill(); },
        release: () => { child.kill(); },
      };
    },
  };
};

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
    terminals: shells(),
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

/** Whether a turn ended at all, by the clock, failing with its own words when it did not. */
const settled = async (actions: Bag[], ms: number): Promise<void> => {
  const end = Date.now() + ms;
  const ending = (): boolean => actions.some((one) => one.type === 'chat/turnComplete' || one.type === 'chat/turnCancelled' || one.type === 'chat/error');
  while (!ending()) {
    if (Date.now() > end) throw new Error(`the turn did not end within ${ms} ms`);
    await new Promise((resolve) => { setTimeout(resolve, 10); });
  }
};

it('does not count the host answering a terminal call as the server\'s silence', { timeout: 15_000 }, async () => {
  /*
   * The tool's bound is shorter than the command the host waits on, and the
   * server says nothing while it waits: a turn that counted the wait as
   * silence would fail here, and this one ends when the command does.
   */
  const { session, actions } = await start(backend([], { openingQuietMs: AFTER_OPENING_MS, toolQuietMs: 800 }), 'quiet-answering');
  session.sendMessage('t1', 'sleepy');
  await settled(actions, 10_000);
  expect(actions.some((one) => one.type === 'chat/error')).toBe(false);
  expect(actions.some((one) => one.type === 'chat/delta' && String(one.content).includes('sleepy=done|exit=0'))).toBe(true);
  expect(actions.find((one) => one.type === 'chat/turnComplete')).toMatchObject({ turnId: 't1' });
});

it('fails a turn that runs past its limit while the server keeps writing', { timeout: 15_000 }, async () => {
  const { session, actions } = await start(backend([], { openingQuietMs: 5_000, turnLimitMs: 3_000 }), 'turn-limit');
  const sent = Date.now();
  session.sendMessage('t1', 'chatty');
  const said = await failure(actions, 8_000);
  expect(said).toContain('acp: the turn ran for');
  expect(said).toContain('past its limit of 3 s');
  expect(Date.now() - sent).toBeGreaterThanOrEqual(2_900);
  expect(actions.some((one) => one.type === 'chat/turnComplete')).toBe(false);
});

it('runs a turn with no limit until a person stops it', { timeout: 15_000 }, async () => {
  const { session, actions } = await start(backend([], { openingQuietMs: 5_000 }), 'turn-no-limit');
  session.sendMessage('t1', 'chatty');
  await new Promise((resolve) => { setTimeout(resolve, 2_500); });
  expect(actions.some((one) => one.type === 'chat/error')).toBe(false);
  expect(actions.some((one) => one.type === 'chat/turnComplete')).toBe(false);

  void session.abort();
  const end = Date.now() + 5_000;
  while (Date.now() < end && !actions.some((one) => one.type === 'chat/turnCancelled')) await new Promise((resolve) => { setTimeout(resolve, 10); });
  expect(actions.some((one) => one.type === 'chat/turnCancelled')).toBe(true);
});

/** A session whose server has answered one turn, so a later call reaches an open server. */
let runningId = 0;
const running = async (flags: string[], bounds: Partial<AcpOptions>): Promise<{ session: Session; actions: Bag[] }> => {
  runningId += 1;
  const held = await start(backend(flags, bounds), `quiet-open-${String(runningId)}`);
  held.session.sendMessage('t1', 'hello');
  await settled(held.actions, 10_000);
  expect(held.actions.find((one) => one.type === 'chat/turnComplete')?.turnId).toBe('t1');
  return held;
};

it('fails a session whose server never answers authenticate', async () => {
  // `initialize` has to answer inside the bound before `authenticate` is
  // reached, so the bound is the one the cases after the opening take.
  const { session, actions } = await start(backend(['--signin', '--silent=authenticate'], {
    openingQuietMs: AFTER_OPENING_MS,
    authenticate: { methodId: 'api-key' },
  }), 'quiet-authenticate');
  session.sendMessage('t1', 'hello');
  expect(await failure(actions, 5_000)).toContain('acp: authenticate had no word from the server');
});

it('fails a model change the server never answers, naming session/set_config_option', async () => {
  const { session } = await running(['--silent=session/set_config_option'], { openingQuietMs: AFTER_OPENING_MS });
  expect(await session.setConfig?.('model', 'thorough')).toContain('acp: session/set_config_option had no word from the server');
});

it('fails a model change through the older call the server never answers', async () => {
  const { session } = await running(['--legacy', '--silent=session/set_model'], { openingQuietMs: AFTER_OPENING_MS });
  expect(await session.setConfig?.('model', 'thorough')).toContain('acp: session/set_model had no word from the server');
});

it('fails a mode change the server never answers, naming session/set_mode', async () => {
  const { session } = await running(['--silent=session/set_mode'], { openingQuietMs: AFTER_OPENING_MS });
  expect(await session.setConfig?.('permissionMode', 'code')).toContain('acp: session/set_mode had no word from the server');
});

it('fails a delete whose server never answers initialize', async () => {
  await expect(forgetSession(optionsFor(['--silent=initialize'], { openingQuietMs: 300 }), 'acp', 'quiet-forgotten'))
    .rejects.toThrow(/acp: initialize had no word from the server for \d+ ms, past its bound of 300 ms/);
});

it('fails a load whose server never answers initialize', async () => {
  await expect(loadedSession(optionsFor(['--silent=initialize'], { openingQuietMs: 300 }), 'acp', 'quiet-loaded'))
    .rejects.toThrow(/acp: initialize had no word from the server/);
});

it('fails a load whose server never answers session/load', async () => {
  await expect(loadedSession(optionsFor(['--silent=session/load'], { openingQuietMs: AFTER_OPENING_MS }), 'acp', 'quiet-load-call'))
    .rejects.toThrow(/acp: session\/load had no word from the server/);
});

it('logs a catalogue whose server never answers initialize, naming the call', async () => {
  const said: string[] = [];
  await catalogueOf(optionsFor(['--silent=initialize'], { openingQuietMs: 300, log: (line) => said.push(line) }), 'acp');
  expect(said.join('\n')).toContain('session/list failed: acp: initialize had no word from the server');
});

it('logs a catalogue whose server never answers session/list, naming the call', async () => {
  const said: string[] = [];
  await catalogueOf(optionsFor(['--silent=session/list'], { openingQuietMs: AFTER_OPENING_MS, log: (line) => said.push(line) }), 'acp');
  expect(said.join('\n')).toContain('session/list failed: acp: session/list had no word from the server');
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
