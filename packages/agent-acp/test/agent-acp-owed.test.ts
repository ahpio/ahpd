import { WAIT_MS } from '../../../tools/wait.ts';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it } from 'vitest';
import { uriOf } from '@ahpd/sdk';
import { createHost } from '../../sdk/src/host.js';
import { acpAgent } from '../src/index.js';
import type { AcpOptions } from '../src/types.js';
import { anyone, signIn } from './people.js';
import type { Peer } from '../../sdk/src/types/rpc.js';
import { checker } from '../../../tools/wire.mjs';

/*
 * A request ahpd owes the server, bounded.
 *
 * A permission, a question, a file or a terminal the server asks for may stay
 * unanswered for as long as the record's `toolRequestBoundMs`, or the bound
 * `toolRequestBounds` names for its method. At the bound the server is
 * answered with an error naming the method and the wait, and the agent goes on
 * from it; a question shown to a person is taken off the chat. With no bound,
 * the request waits as long as the server does. A permission the server
 * withdraws with `$/cancel_request` is taken off the chat the same way.
 */

const FIXTURE = fileURLToPath(new URL('./fixtures/acp-server.mjs', import.meta.url));

function peer(): Peer & { notes: { method: string; params: unknown }[] } {
  const notes: { method: string; params: unknown }[] = [];
  return {
    notes,
    send: () => {},
    notify: (method, params) => notes.push({ method, params }),
    request: async () => ({}),
    answered: () => {},
    close: async () => {},
  };
}

/** Wait for a condition by the clock, failing with its own words. */
const until = async (check: () => boolean, ms = WAIT_MS): Promise<void> => {
  const limit = Date.now() + ms;
  while (!check()) {
    if (Date.now() > limit) throw new Error(`still waiting after ${ms} ms`);
    await new Promise((r) => { setTimeout(r, 5); });
  }
};

const pause = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });

type Note = { channel: string; action: Record<string, unknown> };

const actions = (p: ReturnType<typeof peer>, channel: string): Note[] => p.notes
  .filter((n) => n.method === 'action')
  .map((n) => n.params as Note)
  .filter((e) => e.channel === channel);

const types = (p: ReturnType<typeof peer>, channel: string): string[] =>
  actions(p, channel).map((e) => String(e.action.type));

/** Everything the server said, as prose. */
const prose = (p: ReturnType<typeof peer>, chatUri: string): string => actions(p, chatUri)
  .filter((e) => e.action.type === 'chat/delta')
  .map((e) => String(e.action.content))
  .join('');

/** The answers the fixture's log holds that are errors, as the server read them. */
const errorsIn = (log: string): { code?: number; message?: string; data?: unknown }[] => readFileSync(log, 'utf8')
  .trim().split('\n').filter((one) => one !== '')
  .map((line) => JSON.parse(line) as { method?: string; error?: { code?: number; message?: string; data?: unknown } })
  .flatMap((one) => (one.method === undefined && one.error !== undefined ? [one.error] : []));

const made: string[] = [];
const running: { client: ReturnType<ReturnType<typeof createHost>['accept']>; uri: string }[] = [];

/** Wait until the host's own catalogue read has written its last line, which a session's server is never sent. */
const listed = async (log: string): Promise<void> => {
  await until(() => existsSync(log) && readFileSync(log, 'utf8').includes('"method":"session/list"'));
};

afterEach(async () => {
  for (const one of running.splice(0)) {
    await one.client.handle({ method: 'disposeSession', params: { channel: one.uri } });
  }
  for (const path of made.splice(0)) {
    await listed(join(path, 'requests.jsonl'));
    await rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

/** A connected client with one ACP session on a record with `bounds`, watching both its channels. */
async function talking(bounds: Partial<AcpOptions> = {}) {
  const path = mkdtempSync(join(tmpdir(), 'ahpd-acp-owed-'));
  made.push(path);
  const log = join(path, 'requests.jsonl');
  const logged: string[] = [];
  const host = createHost({
    path,
    agents: [acpAgent({
      command: process.execPath, args: [FIXTURE], env: { ACP_LOG: log }, provider: 'acp',
      log: (line) => { logged.push(line); },
      ...bounds,
    })],
    users: anyone(),
    personPermissionsDir: mkdtempSync(join(tmpdir(), 'ahpd-acp-owed-people-')),
  });
  const p = peer();
  const client = host.accept(p);
  await client.handle({
    method: 'initialize',
    params: { clientId: 'probe', protocolVersions: ['0.9.0'], initialSubscriptions: ['ahp-root://'] },
  });
  await signIn(client);
  const uri = 'ahp-session:/owed';
  await client.handle({
    method: 'dispatchAction',
    params: { channel: 'ahp-root://', action: { type: 'root/configChanged', config: { workspaceTrust: { enabled: true, trustedUris: [uriOf(path)] } } } },
  });
  await client.handle({
    method: 'createSession',
    params: { channel: uri, provider: 'acp', workingDirectories: [`file://${path}`] },
  });
  const opened = await client.handle({ method: 'subscribe', params: { channel: uri } }) as { snapshot: { state: { defaultChat: string } } };
  const chatUri = opened.snapshot.state.defaultChat;
  await client.handle({ method: 'subscribe', params: { channel: chatUri } });
  running.push({ client, uri });
  const begin = (text: string): void => {
    void client.handle({
      method: 'dispatchAction',
      params: { channel: chatUri, action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { text, origin: { kind: 'user' } } } },
    });
  };
  const ended = (): Promise<void> => until(() => types(p, chatUri).includes('chat/turnComplete'));
  return { client, peer: p, uri, chatUri, log, logged, begin, ended };
}

/** The call's state on the chat, read off a fresh snapshot. */
const callOn = async (client: Awaited<ReturnType<typeof talking>>['client'], chatUri: string): Promise<{ status?: string } | undefined> => {
  const snapshot = await client.handle({ method: 'subscribe', params: { channel: chatUri } }) as {
    snapshot: { state: { activeTurn?: { responseParts: { toolCall?: { toolCallId: string; status: string } }[] } } };
  };
  return snapshot.snapshot.state.activeTurn?.responseParts.find((one) => one.toolCall?.toolCallId === 'call-owed')?.toolCall;
};

/** The call's state on the chat's last finished turn, read off a fresh snapshot. */
const heldOn = async (client: Awaited<ReturnType<typeof talking>>['client'], chatUri: string): Promise<{ status?: string; reason?: string } | undefined> => {
  const snapshot = await client.handle({ method: 'subscribe', params: { channel: chatUri } }) as {
    snapshot: { state: { turns: { responseParts: { toolCall?: { toolCallId: string; status: string } }[] }[] } };
  };
  return snapshot.snapshot.state.turns.at(-1)?.responseParts.find((one) => one.toolCall?.toolCallId === 'call-owed')?.toolCall;
};

/** The cancellation that took the permission off the chat, and the removal of its entry, each checked against the protocol. */
const takenDown = (p: ReturnType<typeof peer>, uri: string, chatUri: string): void => {
  const refused = actions(p, chatUri).filter((e) => e.action.type === 'chat/toolCallConfirmed');
  expect(refused.map((e) => e.action)).toEqual([{
    type: 'chat/toolCallConfirmed', turnId: 't1', toolCallId: 'call-owed', approved: false, reason: 'skipped',
  }]);
  const removed = actions(p, uri).filter((e) => e.action.type === 'session/inputNeededRemoved');
  expect(removed).toHaveLength(1);
  const check = checker();
  const frames = p.notes.filter((n) => n.method === 'action' && ['chat/toolCallConfirmed', 'session/inputNeededRemoved'].includes(String((n.params as Note).action.type)));
  expect(frames.flatMap((frame) => check.frame(frame)).map((one) => `${one.def} ${one.at} ${one.what}`)).toEqual([]);
};

it('leaves an unanswered permission open where no bound is set', async () => {
  const { client, peer: p, uri, chatUri, log, logged, begin, ended } = await talking();
  begin('owed now');
  await until(() => types(p, uri).includes('session/inputNeededSet'));
  await pause(600);

  // Nothing answered the server, and the question is still the person's.
  expect(errorsIn(log)).toEqual([]);
  expect(types(p, chatUri)).not.toContain('chat/toolCallConfirmed');
  expect((await callOn(client, chatUri))?.status).toBe('pending-confirmation');
  expect(logged.filter((line) => /got no reply/.test(line))).toEqual([]);

  client.handle({
    method: 'dispatchAction',
    params: { channel: chatUri, action: { type: 'chat/toolCallConfirmed', turnId: 't1', toolCallId: 'call-owed', approved: true, confirmed: 'user-action' } },
  });
  await ended();
  expect(prose(p, chatUri)).toContain('owed=yes-once');
});

it('answers a permission nobody decides with an error at its bound, takes it off the chat, and the turn goes on', async () => {
  const { client, peer: p, uri, chatUri, log, logged, begin, ended } = await talking({ toolRequestBoundMs: 300 });
  begin('owed now');
  await ended();

  // The server got the error by name, with the method and the wait as its data, and went on from it.
  const errors = errorsIn(log);
  expect(errors).toHaveLength(1);
  expect(errors[0]?.code).toBe(-32603);
  expect(errors[0]?.message).toMatch(/^tool request session\/request_permission got no reply in \d+ ms$/);
  expect(errors[0]?.data).toEqual({ method: 'session/request_permission', waitedMs: expect.any(Number) });
  expect(prose(p, chatUri)).toMatch(/owed=tool request session\/request_permission got no reply in \d+ ms/);
  expect(types(p, chatUri)).not.toContain('chat/error');
  takenDown(p, uri, chatUri);
  // The session's own snapshot says the same: nobody refused it, so it is skipped.
  expect(await heldOn(client, chatUri)).toMatchObject({ status: 'cancelled', reason: 'skipped' });
  // Said once, at the expiry.
  expect(logged.filter((line) => /got no reply in \d+ ms, so that error is its answer/.test(line))).toHaveLength(1);
});

it('uses the per-method bound over the record\'s', async () => {
  const { peer: p, uri, chatUri, log, begin, ended } = await talking({
    toolRequestBoundMs: 60_000,
    toolRequestBounds: { 'session/request_permission': 200 },
  });
  const began = Date.now();
  begin('owed now');
  await ended();
  // Well inside the minute the record's bound would have taken: this method's own decided it.
  expect(Date.now() - began).toBeLessThan(WAIT_MS);
  expect(errorsIn(log)[0]?.message).toMatch(/^tool request session\/request_permission got no reply in \d+ ms$/);
  takenDown(p, uri, chatUri);
});

it('hands an answer inside the bound to the server, and says nothing about it', async () => {
  const { client, peer: p, uri, chatUri, log, logged, begin, ended } = await talking({ toolRequestBoundMs: 800 });
  begin('owed now');
  await until(() => types(p, uri).includes('session/inputNeededSet'));
  client.handle({
    method: 'dispatchAction',
    params: { channel: chatUri, action: { type: 'chat/toolCallConfirmed', turnId: 't1', toolCallId: 'call-owed', approved: true, confirmed: 'user-action' } },
  });
  await ended();
  expect(prose(p, chatUri)).toContain('owed=yes-once');
  // Past the bound, nothing expired: the answer cleared it.
  await pause(1_000);
  expect(errorsIn(log)).toEqual([]);
  expect(logged.filter((line) => /got no reply/.test(line))).toEqual([]);
});

it('takes a permission the server withdraws off the chat, as an expired one', async () => {
  const { peer: p, uri, chatUri, log, begin, ended } = await talking();
  begin('owedwithdraw now');
  await until(() => types(p, uri).includes('session/inputNeededSet'));
  writeFileSync(`${log}.go`, '');
  await ended();
  // The server is answered the protocol's refusal, and the question leaves the chat.
  expect(prose(p, chatUri)).toContain('owed=cancelled');
  takenDown(p, uri, chatUri);
});

it('takes a question off the chat at its bound', async () => {
  const { peer: p, uri, chatUri, log, begin, ended } = await talking({ toolRequestBounds: { 'elicitation/create': 300 } });
  begin('elicitcancel now');
  await ended();
  expect(errorsIn(log)[0]?.message).toMatch(/^tool request elicitation\/create got no reply in \d+ ms$/);
  const asked = actions(p, chatUri).find((e) => e.action.type === 'chat/inputRequested')?.action.request as { id?: string } | undefined;
  expect(actions(p, chatUri).filter((e) => e.action.type === 'chat/inputCompleted').map((e) => e.action))
    .toEqual([{ type: 'chat/inputCompleted', requestId: asked?.id, response: 'cancel' }]);
  expect(actions(p, uri).filter((e) => e.action.type === 'session/inputNeededRemoved')).toHaveLength(1);
  const check = checker();
  const frames = p.notes.filter((n) => n.method === 'action' && (n.params as Note).action.type === 'chat/inputCompleted');
  expect(frames.flatMap((frame) => check.frame(frame)).map((one) => `${one.def} ${one.at} ${one.what}`)).toEqual([]);
});
