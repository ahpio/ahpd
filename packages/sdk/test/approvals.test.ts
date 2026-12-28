/*
 * One list of what waits for a person.
 *
 * A session's tool confirmation is an item on the host's list under the
 * session's own `inputNeeded` id. The first answer wins from the chat or the
 * list, the item goes from both, and a later answer is told it was already
 * answered. A person sees an item only where they could answer it in its chat.
 */

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHost } from '../src/host.js';
import { createApprovals } from '../src/host/approvals.js';
import { ROOT } from '../src/host/channels.js';
import { fileResources } from '../src/resources/resources.js';
import { echo } from '../../../examples/echo/agent.js';
import { clearFolder } from '../../../tools/holders.ts';
import { WAIT_MS } from '../../../tools/wait.ts';
import { directory, RECORD } from './users-gate-helpers.js';
import type { Bag } from './users-gate-helpers.js';
import type { HostContext } from '../src/host/context.js';
import type { Agent, Start } from '../src/types/agent.js';
import type { ConnectorRef } from '../src/types/connectors.js';
import type { ApprovalEvent } from '../src/types/events.js';
import type { HostOptions } from '../src/types/host.js';
import type { Peer } from '../src/types/rpc.js';
import type { Session } from '../src/types/session.js';
import type { Grant } from '../src/types/users.js';

let dir = '';
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'ahpd-approvals-')); });
afterEach(() => { clearFolder(dir); });

/** A client keeping every notification it was sent. */
const listening = (): Peer & { heard: { method: string; params: Bag }[] } => {
  const heard: { method: string; params: Bag }[] = [];
  return {
    heard,
    send: () => {},
    notify: (method, params) => { heard.push({ method, params: params as Bag }); },
    request: async () => ({}),
    answered: () => {},
    close: () => {},
  };
};

const until = async (ready: () => boolean, what: string): Promise<void> => {
  const end = Date.now() + WAIT_MS;
  while (Date.now() < end) {
    if (ready()) return;
    await new Promise((done) => { setTimeout(done, 5); });
  }
  throw new Error(`${what} never happened`);
};

/** The echo backend, asking about one call of `do_it` in each turn, and keeping each answer it is handed. */
const asking = (confirmed: { toolCallId: string; approved: boolean }[]): Agent => {
  const base = echo({ path: dir, pace: 3000 });
  return {
    ...base,
    create: (start: Start): Session => {
      const session = base.create(start) as Session;
      return {
        ...session,
        sendMessage: (...args: Parameters<Session['sendMessage']>) => {
          session.sendMessage(...args);
          const turnId = args[0];
          const toolCallId = `call-${turnId}`;
          start.emit('chat', { type: 'chat/toolCallStart', turnId, toolCallId, toolName: 'do_it', displayName: 'Do it' });
          start.emit('chat', { type: 'chat/toolCallReady', turnId, toolCallId, invocationMessage: 'Run it', toolInput: '{"connector":"work"}', confirmationTitle: 'Run it?' });
        },
        confirm: (toolCallId: string, approved: boolean) => {
          confirmed.push({ toolCallId, approved });
          return true;
        },
      };
    },
  };
};

/** A host with one session whose chat waits on a call, and a client in it. */
const waiting = async (over: Partial<HostOptions> = {}, people?: Record<string, Grant[]>, as = 'alice') => {
  const confirmed: { toolCallId: string; approved: boolean }[] = [];
  const events: ApprovalEvent[] = [];
  const made = createHost({
    path: dir, agents: [asking(confirmed)], resources: fileResources(),
    ...(people === undefined ? {} : { users: directory(people) }),
    events: { approval: [{ by: 'test', context: {} as never, handle: (event) => { events.push(event); } }] },
    ...over,
  });
  const join = async (token?: string): Promise<{ client: ReturnType<typeof made.accept>; peer: ReturnType<typeof listening> }> => {
    const peer = listening();
    const client = made.accept(peer);
    await client.handle({ method: 'initialize', params: { clientId: token ?? 'window', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
    if (token !== undefined) await client.handle({ method: 'authenticate', params: { channel: ROOT, resource: RECORD.resource, token } });
    return { client, peer };
  };
  const owner = await join(people === undefined ? undefined : as);
  const session = 'ahp-session:/one';
  await owner.client.handle({ method: 'createSession', params: { channel: session, provider: 'echo' } });
  const chat = ((await owner.client.handle({ method: 'subscribe', params: { channel: session } })) as { snapshot: { state: { defaultChat: string } } }).snapshot.state.defaultChat;
  await owner.client.handle({ method: 'subscribe', params: { channel: chat } });
  let seq = 0;
  const send = async (who: typeof owner, channel: string, action: Bag): Promise<void> => {
    seq += 1;
    await who.client.handle({ method: 'dispatchAction', params: { channel, clientSeq: seq, action } });
  };
  const start = async (at: string, turnId: string): Promise<void> => {
    await send(owner, at, { type: 'chat/turnStarted', turnId, startedAt: new Date().toISOString(), message: { text: 'go', origin: { kind: 'user' } } });
  };
  const list = async (who = owner): Promise<Bag[]> =>
    ((await who.client.handle({ method: 'x-ahpd/approvals/list', params: {} })) as { items: Bag[] }).items;
  const answer = async (who: typeof owner, params: Bag): Promise<unknown> =>
    await who.client.handle({ method: 'x-ahpd/approvals/answer', params }).then(
      (result) => result,
      (error: { message: string }) => ({ error: error.message }),
    );
  return { made, owner, join, session, chat, send, start, list, answer, confirmed, events };
};

describe('a session\'s tool confirmation on the list', () => {
  it('is the session\'s own entry, with what its confirmation shows', async () => {
    const world = await waiting();
    try {
      await world.start(world.chat, 't1');
      await until(() => world.events.some((one) => one.state === 'waiting'), 'the item');
      const items = await world.list();
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({
        id: `toolConfirmation:${world.chat}:t1:call-t1`,
        kind: 'tool',
        source: 'session',
        session: world.session,
        chat: world.chat,
        tool: 'do_it',
        title: 'Run it?',
        input: '{"connector":"work"}',
        connector: 'work',
      });
      // The same id the session's own list says.
      const state = ((await world.owner.client.handle({ method: 'subscribe', params: { channel: world.session } })) as { snapshot: { state: Bag } }).snapshot.state;
      expect((state.inputNeeded as Bag[]).map((one) => one.id)).toEqual([items[0]?.id]);
      // Said on the root channel, with the item.
      expect(world.owner.peer.heard.some((one) => one.method === 'x-ahpd/approvals/changed' && one.params.item?.id === items[0]?.id)).toBe(true);
    } finally {
      await world.made.close();
    }
  });

  it('goes from the list when the chat answers, and a later answer from the list is told already answered', async () => {
    const world = await waiting();
    try {
      await world.start(world.chat, 't1');
      await until(() => world.events.some((one) => one.state === 'waiting'), 'the item');
      const [item] = await world.list();
      await world.send(world.owner, world.chat, { type: 'chat/toolCallConfirmed', turnId: 't1', toolCallId: 'call-t1', approved: true });
      expect(world.confirmed).toEqual([{ toolCallId: 'call-t1', approved: true }]);
      expect(await world.list()).toEqual([]);
      expect(world.events.map((one) => one.state)).toEqual(['waiting', 'answered']);
      expect(world.owner.peer.heard.some((one) => one.method === 'x-ahpd/approvals/changed' && one.params.removed?.id === item?.id && one.params.removed?.why === 'answered')).toBe(true);
      expect(await world.answer(world.owner, { id: item?.id, approved: false })).toEqual({ error: `${String(item?.id)} is already answered` });
      expect(world.confirmed).toHaveLength(1);
    } finally {
      await world.made.close();
    }
  });

  it('answered from the list resolves the chat, as the chat\'s own answer', async () => {
    const world = await waiting();
    try {
      await world.start(world.chat, 't1');
      await until(() => world.events.some((one) => one.state === 'waiting'), 'the item');
      const [item] = await world.list();
      expect(await world.answer(world.owner, { id: item?.id, approved: true })).toEqual({ answered: true });
      expect(world.confirmed).toEqual([{ toolCallId: 'call-t1', approved: true }]);
      const chat = ((await world.owner.client.handle({ method: 'subscribe', params: { channel: world.chat } })) as { snapshot: { state: Bag } }).snapshot.state;
      const call = ((chat.activeTurn as Bag).responseParts as Bag[]).find((part) => part.toolCall?.toolCallId === 'call-t1')?.toolCall as Bag;
      expect(call.status).not.toBe('pending-confirmation');
      expect(await world.list()).toEqual([]);
      expect(world.events.map((one) => one.state)).toEqual(['waiting', 'answered']);
      // The chat's answer after it is refused as a call the chat no longer waits on.
      await world.send(world.owner, world.chat, { type: 'chat/toolCallConfirmed', turnId: 't1', toolCallId: 'call-t1', approved: false });
      expect(world.owner.peer.heard.some((one) => one.method === 'action' && String(one.params.rejectionReason ?? '').includes('not a call this chat is waiting'))).toBe(true);
      expect(world.confirmed).toHaveLength(1);
    } finally {
      await world.made.close();
    }
  });

  it('takes one of two answers that race, and tells the second it was already answered', async () => {
    const world = await waiting();
    try {
      await world.start(world.chat, 't1');
      await until(() => world.events.some((one) => one.state === 'waiting'), 'the item');
      const [item] = await world.list();
      const second = await world.join();
      const both = await Promise.all([
        world.answer(world.owner, { id: item?.id, approved: true }),
        world.answer(second, { id: item?.id, approved: false }),
      ]);
      expect(both).toContainEqual({ answered: true });
      expect(both).toContainEqual({ error: `${String(item?.id)} is already answered` });
      expect(world.confirmed).toEqual([{ toolCallId: 'call-t1', approved: true }]);
    } finally {
      await world.made.close();
    }
  });

  it('goes for every chat an Allow in this Session covers, answered once', async () => {
    const world = await waiting();
    try {
      const other = 'ahp-chat:/one/second';
      await world.owner.client.handle({ method: 'createChat', params: { channel: world.session, chat: other } });
      await world.owner.client.handle({ method: 'subscribe', params: { channel: other } });
      await world.start(world.chat, 't1');
      await world.start(other, 't2');
      await until(() => world.events.filter((one) => one.state === 'waiting').length === 2, 'both items');
      const [first] = await world.list();
      expect(first?.options?.map((one: Bag) => one.id)).toContain('allow-session');
      expect(await world.answer(world.owner, { id: first?.id, approved: true, option: 'allow-session' })).toEqual({ answered: true });
      await until(() => world.confirmed.length === 2, 'the second call approved by the kept grant');
      expect(await world.list()).toEqual([]);
      expect(world.events.filter((one) => one.state === 'answered')).toHaveLength(2);
    } finally {
      await world.made.close();
    }
  });

  it('refuses an answer of the wrong kind, and an id nothing waits on', async () => {
    const world = await waiting();
    try {
      await world.start(world.chat, 't1');
      await until(() => world.events.some((one) => one.state === 'waiting'), 'the item');
      const [item] = await world.list();
      expect(await world.answer(world.owner, { id: item?.id, response: 'accept' })).toEqual({ error: `${String(item?.id)} is a tool call: answer it with approved` });
      expect(await world.answer(world.owner, { id: 'nothing' })).toEqual({ error: 'Give approved, for a tool, or response, for a question' });
      expect(await world.answer(world.owner, { id: 'nothing', approved: true })).toEqual({ error: 'nothing is not waiting' });
    } finally {
      await world.made.close();
    }
  });
});

describe('who sees an item', () => {
  const people: Record<string, Grant[]> = {
    alice: ['session:read', 'session:write', 'chat:read', 'chat:write', 'approval:answer'],
    bob: ['session:read', 'session:write', 'chat:read', 'chat:write', 'approval:answer'],
    carol: ['session:read', 'session:write', 'session:others', 'chat:read', 'chat:write', 'approval:answer'],
    dave: ['session:read', 'session:write', 'session:others', 'chat:read', 'chat:write'],
    erin: ['session:read', 'session:others', 'approval:answer'],
  };

  it('shows a session\'s item to its owner and to whoever may answer in it, and to nobody else', async () => {
    const world = await waiting({}, people);
    try {
      await world.start(world.chat, 't1');
      await until(() => world.events.some((one) => one.state === 'waiting'), 'the item');
      const [item] = await world.list();
      expect(item?.owner).toBe('user:alice');
      const bob = await world.join('bob');
      const carol = await world.join('carol');
      const dave = await world.join('dave');
      const erin = await world.join('erin');
      // Bob may answer a chat, but not in Alice's session.
      expect(await world.list(bob)).toEqual([]);
      expect(await world.answer(bob, { id: item?.id, approved: true })).toEqual({ error: `${String(item?.id)} is not waiting` });
      // Erin may see other people's sessions but not answer a chat.
      expect(await world.list(erin)).toEqual([]);
      // Dave could answer in the chat, but does not hold approval:answer.
      expect(await world.answer(dave, { id: item?.id, approved: true })).toMatchObject({ error: expect.stringContaining('approval:answer') });
      // The change is said to those who may answer it alone.
      expect(bob.peer.heard.some((one) => one.method === 'x-ahpd/approvals/changed')).toBe(false);
      expect((await world.list(carol)).map((one) => one.id)).toEqual([item?.id]);
      expect(await world.answer(carol, { id: item?.id, approved: false })).toEqual({ answered: true });
      expect(world.confirmed).toEqual([{ toolCallId: 'call-t1', approved: false }]);
    } finally {
      await world.made.close();
    }
  });
});

/*
 * A sessionless item's event names its connector as a person reads it: the
 * account its last check named, else its title (Softov 2026-12-28).
 */
describe('the connector an item\'s event names', () => {
  const refs: ConnectorRef[] = [
    { id: 'wpb', adapter: 'whatsapp', owner: 'host', title: 'WPB', account: '+55 67 99999-6777 · Shop' },
    { id: 'insta', adapter: 'instagram', owner: 'host', title: 'Insta' },
    { id: 'bare', adapter: 'instagram', owner: 'host' },
  ];
  const events: ApprovalEvent[] = [];
  const approvals = createApprovals({
    options: { connectors: { refs: () => refs, run: async () => '' } },
    broadcast: () => undefined,
    fire: async (event: ApprovalEvent) => { events.push(event); },
  } as unknown as HostContext);
  const waited = (connector: string | undefined): ApprovalEvent | undefined => {
    events.length = 0;
    const stop = new AbortController();
    void approvals.wait({ source: 'plugin', tool: 'send_message', plugin: 'flow', ...(connector === undefined ? {} : { connector }), seconds: 60, signal: stop.signal });
    stop.abort();
    return events.find((one) => one.state === 'waiting');
  };

  it('is the account where the check named one, else the title, else nothing', () => {
    expect(waited('wpb')).toMatchObject({ connector: 'wpb', connectorLabel: '+55 67 99999-6777 · Shop' });
    expect(waited('insta')).toMatchObject({ connector: 'insta', connectorLabel: 'Insta' });
    expect(waited('bare')?.connectorLabel).toBeUndefined();
    expect(waited('gone')).toMatchObject({ connector: 'gone' });
    expect(waited('gone')?.connectorLabel).toBeUndefined();
    expect(waited(undefined)?.connector).toBeUndefined();
  });

  it('is on the item the list shows, as on its event', () => {
    const stop = new AbortController();
    void approvals.wait({ source: 'scheduled', tool: 'send_message', connector: 'wpb', seconds: 60, signal: stop.signal });
    const [item] = approvals.list({} as never);
    stop.abort();
    expect(item).toMatchObject({ connector: 'wpb', connectorLabel: '+55 67 99999-6777 · Shop' });
  });
});
