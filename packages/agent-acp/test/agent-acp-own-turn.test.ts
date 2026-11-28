import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it } from 'vitest';
import { DEFAULT_CLIENT_TOOL_TIMEOUT_MS } from '../../sdk/src/tools/clientcalls.js';
import type { Agent, Bag, Session, Start } from '@ahpd/sdk';
import { acpAgent } from '../src/index.js';
import { watchedSession } from '../src/catalog.js';
import type { AcpOptions } from '../src/types.js';
import { clearFolder } from '../../../tools/holders.ts';
import { WAIT_MS } from '../../../tools/wait.ts';

/*
 * Work the agent starts on its own.
 *
 * An update that arrives while no turn runs and no load replays opens a turn
 * of the agent's own, which ends once the server has been quiet for
 * `ownTurnQuietMs`, when a prompt starts, or when a person stops it.
 */

const FIXTURE = fileURLToPath(new URL('./fixtures/acp-server.mjs', import.meta.url));

const made: string[] = [];
const started: Session[] = [];

afterEach(async () => {
  for (const session of started.splice(0)) await session.close();
  for (const path of made.splice(0)) clearFolder(path);
});

/** The backend, on a fixture that starts work of its own 200 ms after its session opens. */
function backend(bounds: Partial<AcpOptions>): Agent {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-acp-own-'));
  made.push(dir);
  return acpAgent({ command: process.execPath, args: [FIXTURE, '--own-after=200'], env: { ACP_LOG: join(dir, 'requests.jsonl') }, provider: 'acp-own', ...bounds });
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

/** The first action `match` takes, once one has been emitted. */
const until = async (actions: Bag[], match: (one: Bag) => boolean): Promise<Bag> => {
  const end = Date.now() + WAIT_MS;
  while (Date.now() < end) {
    const found = actions.find(match);
    if (found !== undefined) return found;
    await new Promise((resolve) => { setTimeout(resolve, 10); });
  }
  throw new Error('the action never came');
};

it('shows updates no prompt asked for in a turn of the agent\'s own, which ends once the server is quiet', async () => {
  const { session, actions } = await start(backend({ ownTurnQuietMs: 300 }), 'own-quiet');
  const opened = await until(actions, (one) => one.type === 'chat/turnStarted');
  const turnId = String(opened.turnId);
  expect(opened.message).toEqual({ text: '', origin: { kind: 'agent' } });

  const ended = await until(actions, (one) => one.type === 'chat/turnComplete');
  expect(ended.turnId).toBe(turnId);
  expect(Number(ended.duration)).toBeGreaterThanOrEqual(250);
  const said = actions.filter((one) => one.turnId === turnId).map((one) => String(one.type));
  expect(said).toContain('chat/responsePart');
  expect(said).toContain('chat/toolCallComplete');

  // Held and recorded as any turn is.
  const turns = session.chatState().turns as Bag[];
  expect(turns.map((one) => one.id)).toEqual([turnId]);
  expect(turns[0]?.state).toBe('complete');
  const record = watchedSession('acp-own', String(session.agentId()));
  expect(record?.turns.map((one) => [one.turnId, one.state, one.message.origin?.kind, one.updates.length])).toEqual([[turnId, 'complete', 'agent', 3]]);
  expect(session.status()).toBe(1);
});

it('ends a turn of the agent\'s own before a prompt starts, rather than queueing the prompt behind it', async () => {
  const { session, actions } = await start(backend({ ownTurnQuietMs: 0 }), 'own-prompt');
  const opened = await until(actions, (one) => one.type === 'chat/turnStarted');
  const turnId = String(opened.turnId);
  // The tool call is the last thing the agent says, so the turn holds all of it.
  await until(actions, (one) => one.type === 'chat/toolCallComplete');

  void session.sendMessage('t1', 'hello');
  const ownEnd = actions.findIndex((one) => one.type === 'chat/turnComplete' && one.turnId === turnId);
  expect(ownEnd).toBeGreaterThanOrEqual(0);
  await until(actions, (one) => one.type === 'chat/turnComplete' && one.turnId === 't1');

  // The host's start of the prompt took its place in every client's state, so
  // it is in no history; the record keeps it.
  expect((session.chatState().turns as Bag[]).map((one) => one.id)).toEqual(['t1']);
  const record = watchedSession('acp-own', String(session.agentId()));
  expect(record?.turns.map((one) => [one.turnId, one.message.origin?.kind])).toEqual([[turnId, 'agent'], ['t1', undefined]]);
});

it('ends a turn of the agent\'s own as cancelled when a person stops it', async () => {
  const { session, actions } = await start(backend({ ownTurnQuietMs: 0 }), 'own-stop');
  const opened = await until(actions, (one) => one.type === 'chat/turnStarted');
  await until(actions, (one) => one.type === 'chat/toolCallComplete');

  void session.abort();
  expect(actions.find((one) => one.type === 'chat/turnCancelled')?.turnId).toBe(opened.turnId);
  expect(session.status()).toBe(1);
});
