import { mkdtempSync, writeFileSync } from 'node:fs';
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

/** The backend, on a fixture that starts work of its own 200 ms after its session opens, with `flags`. */
function backend(bounds: Partial<AcpOptions>, flags: string[] = []): Agent {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-acp-own-'));
  made.push(dir);
  return acpAgent({ command: process.execPath, args: [FIXTURE, '--own-after=200', ...flags], env: { ACP_LOG: join(dir, 'requests.jsonl') }, provider: 'acp-own', ...bounds });
}

/** Tell the fixture of the last backend made to go on, by writing `<ACP_LOG>.go`. */
const go = (): void => { writeFileSync(join(made.at(-1) ?? '', 'requests.jsonl.go'), ''); };

/** A session, and every action it emitted. */
async function start(agent: Agent, id: string, more: Partial<Start> = {}): Promise<{ session: Session; actions: Bag[] }> {
  const actions: Bag[] = [];
  const opening: Start = {
    uri: `ahp-session:/${id}`,
    chatUri: `ahp-chat:/${id}`,
    settings: {},
    schema: () => ({ type: 'object', properties: {} }),
    emit: (_channel, action) => { actions.push(action as Bag); },
    clientToolTimeoutMs: DEFAULT_CLIENT_TOOL_TIMEOUT_MS,
    trusted: () => true,
    ...more,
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

  // In the history above the prompt's turn, and in the record.
  expect((session.chatState().turns as Bag[]).map((one) => one.id)).toEqual([turnId, 't1']);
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

it('ends a turn of the agent\'s own when its server exits', async () => {
  const { session, actions } = await start(backend({ ownTurnQuietMs: 0 }, ['--own-exits']), 'own-exit');
  const opened = await until(actions, (one) => one.type === 'chat/turnStarted');
  await until(actions, (one) => one.type === 'chat/toolCallComplete');

  go();
  const ended = await until(actions, (one) => one.type === 'chat/turnComplete');
  expect(ended.turnId).toBe(opened.turnId);
  expect((session.chatState().turns as Bag[]).map((one) => [one.id, one.state])).toEqual([[opened.turnId, 'complete']]);
  expect(session.status()).toBe(1);
});

it('keeps a tool call longer than the quiet bound in one turn of the agent\'s own', async () => {
  const { session, actions } = await start(backend({ ownTurnQuietMs: 200 }, ['--own-held']), 'own-long-tool');
  const opened = await until(actions, (one) => one.type === 'chat/turnStarted');
  // Named as every other turn of the host is, so two in one millisecond differ.
  expect(String(opened.turnId)).toMatch(/^turn-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  await until(actions, (one) => one.type === 'chat/toolCallStart');
  // Past the quiet bound three times over, with the call still open.
  await new Promise((resolve) => { setTimeout(resolve, 700); });
  expect(actions.some((one) => one.type === 'chat/turnComplete')).toBe(false);

  go();
  const ended = await until(actions, (one) => one.type === 'chat/turnComplete');
  expect(ended.turnId).toBe(opened.turnId);
  expect(actions.filter((one) => one.type === 'chat/turnStarted')).toHaveLength(1);
  expect(actions.find((one) => one.type === 'chat/toolCallComplete')?.turnId).toBe(opened.turnId);
  expect(session.status()).toBe(1);
});

it('keeps an attachment the host is still keeping in the agent\'s own turn when a prompt arrives', async () => {
  let release = (): void => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let storing = false;
  const { session, actions } = await start(backend({ ownTurnQuietMs: 0 }, ['--own-image']), 'own-kept', {
    storeToolResultResource: async (resource) => {
      storing = true;
      await gate;
      return { uri: 'session-db-resource:/image', contentType: resource.contentType, sizeHint: resource.bytes.byteLength };
    },
  });
  const opened = await until(actions, (one) => one.type === 'chat/turnStarted');
  const turnId = String(opened.turnId);
  const end = Date.now() + WAIT_MS;
  while (!storing && Date.now() < end) await new Promise((resolve) => { setTimeout(resolve, 10); });
  expect(storing).toBe(true);

  void session.sendMessage('t1', 'hello');
  expect(actions.some((one) => one.type === 'chat/turnComplete' && one.turnId === turnId)).toBe(false);
  release();
  await until(actions, (one) => one.type === 'chat/turnComplete' && one.turnId === 't1');

  const turns = session.chatState().turns as Bag[];
  expect(turns.map((one) => one.id)).toEqual([turnId, 't1']);
  const parts = (turns[0]?.responseParts ?? []) as Bag[];
  expect(parts.some((one) => one.kind === 'contentRef' && one.uri === 'session-db-resource:/image')).toBe(true);
});
