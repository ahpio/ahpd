/*
 * A scheduled tool call: an automation that calls one host tool, with no session.
 *
 * An agent schedules it with `schedule_tool_call`. A run reads the permission
 * rules again: a deny fails it, an allow runs it, and anything else asks the
 * owner and waits `wait` seconds for the answer. `0` fails at once. The run
 * settles on the call's outcome, and the owner is told through the
 * `scheduled_call` event.
 */

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { createHost } from '../src/host.js';
import { AUTOMATIONS } from '../src/host/channels.js';
import { memoryAutomations } from '../src/automations/automations.js';
import { memorySessions } from '../src/sessions/sessions.js';
import { connectorsChannel } from '../src/connectors/channel.js';
import { memoryRecords } from '../src/resources/records.js';
import type { ActionCall, Connector, ServedAdapter } from '../src/types/connectors.js';
import { scheduledCallTools } from '../src/tools/scheduledcalls.js';
import { echo } from '../../../examples/echo/agent.js';
import type { Agent, BoundTool, Start } from '../src/types/agent.js';
import type { Bag } from '../src/types/common.js';
import type { ScheduledCallEvent } from '../src/types/events.js';
import type { HostTool } from '../src/types/host.js';
import type { Peer } from '../src/types/rpc.js';
import type { Session } from '../src/types/session.js';
import type { Grant } from '../src/types/users.js';
import { directory, RECORD } from './users-gate-helpers.js';
import { WAIT_MS } from '../../../tools/wait.ts';
import { clearFolder } from '../../../tools/holders.ts';

let made: string[] = [];
afterEach(() => {
  for (const dir of made) clearFolder(dir);
  made = [];
});

/** A peer that keeps the reasons the host refused its actions with. */
const peer = (): Peer & { refused: string[] } => {
  const refused: string[] = [];
  return {
    refused,
    send: () => {}, request: async () => ({}), answered: () => {}, close: () => {},
    notify: (method: string, params: unknown) => {
      const said = params as { rejectionReason?: unknown };
      if (method === 'action' && typeof said.rejectionReason === 'string') refused.push(said.rejectionReason);
    },
  };
};

const settle = async (times = 8): Promise<void> => {
  for (let i = 0; i < times; i++) await new Promise((r) => { setTimeout(r, 0); });
};

const until = async (ready: () => boolean | Promise<boolean>, what: string, ms = WAIT_MS): Promise<void> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await ready()) return;
    await new Promise((r) => { setTimeout(r, 5); });
  }
  throw new Error(`${what} never happened in ${ms} ms`);
};

/** A host with one sessionless tool, `note_it`, that keeps what it was called with. */
const serving = async (options: { eligible?: Record<string, boolean>; sessionOnly?: boolean; connector?: boolean; people?: boolean; bob?: Grant[] } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-call-'));
  made.push(dir);
  const calls: Bag[] = [];
  const events: ScheduledCallEvent[] = [];
  const handed = new Map<string, BoundTool[]>();
  // With people, a turn has to be running for a tool to know who is behind it.
  const base = echo({ path: dir, pace: options.people === true ? 3000 : 0 });
  const agent: Agent = {
    ...base,
    create: (start: Start): Session => {
      handed.set(start.chatUri, start.tools ?? []);
      return base.create(start);
    },
  };
  const note: HostTool = {
    definition: { name: 'note_it', title: 'Note it', description: 'Keeps a note.', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } },
    ...(options.sessionOnly === true ? {} : { sessionless: true }),
    run: (input) => {
      calls.push(input);
      return `noted ${String(input.text)}`;
    },
  };
  const automations = memoryAutomations();
  // One adapter with one action, for the case of a connector the session names by alias.
  const ran: { id: string; input: Bag; via?: unknown }[] = [];
  const adapter: ServedAdapter = {
    name: 'mail', title: 'Mail', description: 'Sends mail.', by: 'test',
    schema: { type: 'object', properties: {} },
    capabilities: [{ type: 'action', name: 'send', title: 'Send', description: 'Sends one mail.', input: { type: 'object', properties: { to: { type: 'string' } } } }],
    open: () => undefined,
    run: async (connector: Connector, _action: string, input: Record<string, unknown>, call?: ActionCall) => {
      // The caller is what the audit record names the call's path by.
      ran.push({ id: connector.id, input, via: call?.caller?.via });
      return 'sent';
    },
  };
  const connectors = connectorsChannel({
    collection: await memoryRecords().collection('connectors', { format: 'json' }),
    adapters: () => ({ mail: adapter }),
    vault: () => undefined,
    check: () => undefined,
  });
  if (options.connector === true) {
    await connectors.methods['x-ahpd/connectors/put']?.handle({ id: 'acct-1', adapter: 'mail', owner: 'host', config: {} }, undefined, 'daemon');
  }
  const host = createHost({
    ...(options.connector === true ? { adapters: { mail: adapter }, connectors: { refs: () => connectors.refs(), run: connectors.run } } : {}),
    path: dir,
    agents: [agent],
    sessions: memorySessions(),
    automations,
    tools: [...scheduledCallTools(), note],
    ...(options.eligible === undefined ? {} : { eligibleForAutoApproval: options.eligible }),
    ...(options.people === true ? { users: directory({ alice: ['*:*'], bob: options.bob ?? ['*:*'] }), personPermissionsDir: join(dir, 'people') } : {}),
    events: { scheduled_call: [{ by: 'test', context: {} as never, handle: (event) => { events.push(event); } }] },
  });
  const seen = peer();
  const client = host.accept(seen);
  const signedIn = async (who: ReturnType<typeof host.accept>, token: string, id: string): Promise<void> => {
    await who.handle({ method: 'initialize', params: { clientId: id, protocolVersions: ['0.9.0'] } });
    await who.handle({ method: 'authenticate', params: { channel: 'ahp-root://', resource: RECORD.resource, token } });
  };
  if (options.people === true) await signedIn(client, 'alice', 'window');
  await client.handle({ method: 'initialize', params: { clientId: 'window', protocolVersions: ['0.9.0'], initialSubscriptions: ['ahp-root://', AUTOMATIONS] } }).catch(() => undefined);
  const otherSeen = peer();
  const other = host.accept(otherSeen);
  if (options.people === true) await signedIn(other, 'bob', 'other');
  let seq = 0;
  const dispatch = async (channel: string, action: Bag): Promise<void> => {
    seq += 1;
    await client.handle({ method: 'dispatchAction', params: { channel, clientSeq: seq, action } });
  };
  /** Write an automation as one connection, and answer the reason it was refused with, or nothing. */
  const write = async (action: Bag, by: 'client' | 'other' = 'client'): Promise<string | undefined> => {
    const [who, said] = by === 'client' ? [client, seen] : [other, otherSeen];
    const before = said.refused.length;
    seq += 1;
    await who.handle({ method: 'dispatchAction', params: { channel: AUTOMATIONS, clientSeq: seq, action } }).catch((error: { message: string }) => { said.refused.push(error.message); });
    await settle();
    return said.refused[before];
  };
  const read = async (channel: string): Promise<Bag> =>
    ((await client.handle({ method: 'subscribe', params: { channel } })) as { snapshot: { state: Bag } }).snapshot.state;
  const permissions = async (value: Bag): Promise<void> => { await dispatch('ahp-root://', { type: 'root/configChanged', config: { permissions: value } }); };

  /** A session whose chat was handed the tools. */
  const open = async (config?: Bag): Promise<(name: string, input: Bag) => Promise<string>> => {
    await client.handle({ method: 'createSession', params: { channel: 'ahp-session:/one', provider: 'echo', ...(config === undefined ? {} : { config }) } });
    const chat = String((await read('ahp-session:/one')).defaultChat);
    await dispatch(chat, { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { text: 'hello', origin: { kind: 'user' } } });
    await until(() => handed.has(chat), 'the chat starting');
    return async (name, input) => {
      const tool = handed.get(chat)?.find((one) => one.definition.name === name);
      if (tool?.run === undefined) throw new Error(`no ${name}`);
      return await tool.run(input);
    };
  };

  /** Press Run on one automation and answer its run. */
  const press = async (automation: string): Promise<string> =>
    ((await client.handle({ method: 'runAutomation', params: { channel: AUTOMATIONS, automation, requestId: `r${String(++seq)}` } })) as { resource: string }).resource;
  const runOf = (run: string) => automations.runOf(run);
  const status = (run: string): string => String(runOf(run)?.lifecycle.status);
  const answer = async (run: string, allow: boolean): Promise<unknown> =>
    await client.handle({ method: 'x-ahpd/answerScheduledCall', params: { run, allow } });

  const list = async (who = client): Promise<Bag[]> =>
    ((await who.handle({ method: 'x-ahpd/approvals/list', params: {} })) as { items: Bag[] }).items;
  const approve = async (params: Bag): Promise<unknown> =>
    await client.handle({ method: 'x-ahpd/approvals/answer', params }).then((result) => result, (error: { message: string }) => ({ error: error.message }));

  return { host, client, other, automations, calls, ran, events, open, press, runOf, status, answer, permissions, list, approve, dir, write };
};

const scheduled = async (world: Awaited<ReturnType<typeof serving>>, extra: Bag = {}): Promise<string> => {
  const call = await world.open();
  const said = await call('schedule_tool_call', { tool: 'note_it', input: { text: 'hi' }, at: '2099-01-01T09:00:00Z', ...extra });
  const automation = /ahp-automation:\/call-[\w-]+/.exec(said)?.[0];
  if (automation === undefined) throw new Error(said);
  return automation;
};

it('schedules a call as an automation with a one-time trigger, and lists and cancels it', async () => {
  const world = await serving();
  const call = await world.open();
  const said = await call('schedule_tool_call', { tool: 'note_it', input: { text: 'hi' }, at: '2099-01-01T09:00:00Z', title: 'Say hi' });
  const automation = /ahp-automation:\/call-[\w-]+/.exec(said)?.[0] ?? '';
  const entry = world.automations.get(automation);
  expect(entry?.definition).toMatchObject({
    title: 'Say hi',
    triggers: [{ kind: 'oneTime', runAt: '2099-01-01T09:00:00.000Z' }],
    _meta: { ahpd: { call: { tool: 'note_it', input: { text: 'hi' }, wait: 1800 } } },
  });
  expect(await call('list_scheduled_tool_calls', {})).toContain(`${automation}\tSay hi\tnote_it\twait 1800s`);
  expect(await call('cancel_scheduled_tool_call', { automation })).toBe(`Cancelled ${automation}.`);
  expect(world.automations.get(automation)).toBeUndefined();
  expect(await call('list_scheduled_tool_calls', {})).toBe('No tool call is scheduled.');
});

it('refuses a schedule in the past, with both times, with a bad wait, and of a tool that needs a session', async () => {
  const world = await serving();
  const call = await world.open();
  await expect(call('schedule_tool_call', { tool: 'note_it', input: {}, at: '2001-01-01T09:00:00Z' })).rejects.toThrow('at is in the past');
  await expect(call('schedule_tool_call', { tool: 'note_it', input: {}, at: '2099-01-01T09:00:00Z', cron: '0 9 * * *' })).rejects.toThrow('Give either at');
  await expect(call('schedule_tool_call', { tool: 'note_it', input: {}, cron: '0 9 * * *', wait: 86_401 })).rejects.toThrow('wait is whole seconds');
  await expect(call('schedule_tool_call', { tool: 'schedule_tool_call', input: {}, cron: '0 9 * * *' })).rejects.toThrow('cannot be scheduled');
  await expect(call('schedule_tool_call', { tool: 'nothing_here', input: {}, cron: '0 9 * * *' })).rejects.toThrow('not a host tool this chat has');
  const sessionOnly = await serving({ sessionOnly: true });
  const inSession = await sessionOnly.open();
  await expect(inSession('schedule_tool_call', { tool: 'note_it', input: {}, cron: '0 9 * * *' })).rejects.toThrow('runs only inside a session');
});

it('runs at once where an allow rule names the tool, and settles the run completed', async () => {
  const world = await serving();
  await world.permissions({ allow: ['host/note_it'], deny: [] });
  const automation = await scheduled(world);
  const run = await world.press(automation);
  await until(() => world.status(run) === 'completed', 'the run completing');
  expect(world.calls).toEqual([{ text: 'hi' }]);
  expect(world.runOf(run)?.sessions).toEqual([]);
  expect(world.events.filter((one) => one.type === 'scheduled_call').map((one) => one.state)).toEqual(['completed']);
});

it('fails where a deny rule names the tool, and calls nothing', async () => {
  const world = await serving();
  await world.permissions({ allow: ['host/note_it'], deny: ['Mcp(host/note_it)'] });
  const run = await world.press(await scheduled(world));
  await until(() => world.status(run) === 'failed', 'the run failing');
  expect(world.calls).toEqual([]);
  expect(world.runOf(run)?.lifecycle.error).toMatchObject({ message: 'A permission rule refuses note_it' });
});

it('asks the owner where no rule allows the call, and runs it once they allow it', async () => {
  const world = await serving();
  const run = await world.press(await scheduled(world));
  await until(() => (world.runOf(run)?.notes?.['ahpd.call'] as Bag | undefined)?.state === 'asking', 'the ask');
  expect(world.status(run)).toBe('running');
  expect(world.calls).toEqual([]);
  const asking = world.events[0];
  expect(asking).toMatchObject({ state: 'asking', tool: 'note_it', automation: expect.stringContaining('ahp-automation:/call-') });
  expect(typeof asking?.until).toBe('string');
  expect(await world.answer(run, true)).toEqual({ answered: true });
  await until(() => world.status(run) === 'completed', 'the run completing');
  expect(world.calls).toEqual([{ text: 'hi' }]);
  // A second answer finds nothing waiting.
  expect(await world.answer(run, true)).toEqual({ answered: false });
});

it('fails when the owner refuses the call', async () => {
  const world = await serving();
  const run = await world.press(await scheduled(world));
  await until(() => (world.runOf(run)?.notes?.['ahpd.call'] as Bag | undefined)?.state === 'asking', 'the ask');
  await world.answer(run, false);
  await until(() => world.status(run) === 'failed', 'the run failing');
  expect(world.calls).toEqual([]);
  expect(world.runOf(run)?.lifecycle.error).toMatchObject({ message: 'The owner refused note_it' });
});

it('fails at once where the call would ask and its wait is 0', async () => {
  const world = await serving();
  const run = await world.press(await scheduled(world, { wait: 0 }));
  await until(() => world.status(run) === 'failed', 'the run failing');
  expect(world.runOf(run)?.lifecycle.error).toMatchObject({ message: 'note_it needs its owner\'s answer, and this call waits for none' });
  expect(world.events.filter((one) => one.type === 'scheduled_call').map((one) => one.state)).toEqual(['failed']);
});

it('fails when nobody answers within the wait', async () => {
  const world = await serving();
  const run = await world.press(await scheduled(world, { wait: 1 }));
  await until(() => world.status(run) === 'failed', 'the run failing', WAIT_MS + 1500);
  expect(world.runOf(run)?.lifecycle.error).toMatchObject({ message: 'Nobody answered note_it in 1 seconds' });
  expect(world.calls).toEqual([]);
});

it('asks where the operator says the tool asks every time, an allow rule notwithstanding, and runs it once answered', async () => {
  const world = await serving({ eligible: { 'host/note_it': false } });
  await world.permissions({ allow: ['host/note_it'], deny: [] });
  const run = await world.press(await scheduled(world));
  await until(() => (world.runOf(run)?.notes?.['ahpd.call'] as Bag | undefined)?.state === 'asking', 'the ask');
  await world.answer(run, true);
  await until(() => world.status(run) === 'completed', 'the run completing');
  expect(world.calls).toEqual([{ text: 'hi' }]);
});

it('ends the wait with no call when the run is cancelled', async () => {
  const world = await serving();
  const run = await world.press(await scheduled(world));
  await until(() => (world.runOf(run)?.notes?.['ahpd.call'] as Bag | undefined)?.state === 'asking', 'the ask');
  await world.client.handle({ method: 'dispatchAction', params: { channel: run, clientSeq: 99, action: { type: 'automationRun/cancelRequested', resource: run } } });
  await until(() => world.status(run) === 'cancelled', 'the run cancelled');
  expect(await world.answer(run, true)).toEqual({ answered: false });
  await settle();
  expect(world.calls).toEqual([]);
});

it('refuses a definition whose call is malformed', async () => {
  const world = await serving();
  await world.client.handle({
    method: 'dispatchAction',
    params: {
      channel: AUTOMATIONS,
      clientSeq: 1,
      action: { type: 'automation/createRequested', resource: 'ahp-automation:/bad', definition: { title: 'bad', enabled: true, message: { text: 'x' }, triggers: [], _meta: { ahpd: { call: { tool: 'note_it', wait: -1 } } } } },
    },
  }).catch(() => undefined);
  await settle();
  expect(world.automations.get('ahp-automation:/bad')).toBeUndefined();
});

it('keeps the connector a session names by alias, by its id, and runs the action on it', async () => {
  const world = await serving({ connector: true });
  await world.permissions({ allow: ['host/mail_send'], deny: [] });
  const call = await world.open({ connectors: { work: 'connectors://mail/acct-1' } });
  const said = await call('schedule_tool_call', { tool: 'mail_send', input: { to: 'a@b.c' }, cron: '0 9 * * *', timeZone: 'Europe/Lisbon' });
  const automation = /ahp-automation:\/call-[\w-]+/.exec(said)?.[0] ?? '';
  expect(world.automations.get(automation)?.definition).toMatchObject({
    triggers: [{ kind: 'schedule', schedule: { expression: '0 9 * * *', timeZone: 'Europe/Lisbon' } }],
    _meta: { ahpd: { call: { tool: 'mail_send', input: { to: 'a@b.c', connector: 'acct-1' } } } },
  });
  await expect(call('schedule_tool_call', { tool: 'mail_send', input: { to: 'a@b.c', connector: 'other' }, cron: '0 9 * * *' })).rejects.toThrow('other is not a mail connector this session binds');
  const run = await world.press(automation);
  await until(() => world.status(run) === 'completed', 'the run completing');
  // The run goes through the sessionless path as an automation's, which the action's audit record names.
  expect(world.ran).toEqual([{ id: 'acct-1', input: { to: 'a@b.c' }, via: 'automation' }]);
});

it('runs as the person who scheduled it, and takes the answer from them alone', async () => {
  const world = await serving({ people: true });
  const automation = await scheduled(world);
  expect(world.automations.get(automation)?._meta?.['ahpd.owner']).toBe('user:alice');
  const run = await world.press(automation);
  await until(() => (world.runOf(run)?.notes?.['ahpd.call'] as Bag | undefined)?.state === 'asking', 'the ask');
  expect(world.events.find((one) => one.type === 'scheduled_call')).toMatchObject({ owner: 'user:alice' });
  expect(await world.other.handle({ method: 'x-ahpd/answerScheduledCall', params: { run, allow: true } })).toEqual({ answered: false });
  expect(await world.answer(run, true)).toEqual({ answered: true });
  await until(() => world.status(run) === 'completed', 'the run completing');
  expect(world.calls).toEqual([{ text: 'hi' }]);
});

it('waits as an item on the host\'s list, answered there once', async () => {
  const world = await serving();
  const automation = await scheduled(world);
  const run = await world.press(automation);
  await until(() => (world.runOf(run)?.notes?.['ahpd.call'] as Bag | undefined)?.state === 'asking', 'the ask');
  const items = await world.list();
  expect(items).toHaveLength(1);
  expect(items[0]).toMatchObject({ kind: 'tool', source: 'scheduled', automation, run, tool: 'note_it', input: '{"text":"hi"}' });
  expect(typeof items[0]?.until).toBe('string');
  expect(await world.approve({ id: items[0]?.id, approved: true })).toEqual({ answered: true });
  await until(() => world.status(run) === 'completed', 'the run completing');
  expect(world.calls).toEqual([{ text: 'hi' }]);
  expect(await world.list()).toEqual([]);
  // The alias finds nothing waiting, and the list says it was answered.
  expect(await world.answer(run, true)).toEqual({ answered: false });
  expect(await world.approve({ id: items[0]?.id, approved: true })).toEqual({ error: `${String(items[0]?.id)} is already answered` });
});

it('lets every waiting run of the tool go on one Always, and asks no more', async () => {
  const world = await serving({ people: true });
  const automation = await scheduled(world);
  const call = await world.open();
  const said = await call('schedule_tool_call', { tool: 'note_it', input: { text: 'hi' }, at: '2099-01-02T09:00:00Z' });
  const another = /ahp-automation:\/call-[\w-]+/.exec(said)?.[0] ?? '';
  const first = await world.press(automation);
  const second = await world.press(another);
  await until(() => [first, second].every((run) => (world.runOf(run)?.notes?.['ahpd.call'] as Bag | undefined)?.state === 'asking'), 'both asks');
  const items = await world.list();
  expect(items).toHaveLength(2);
  // Bob holds `*:*`, but the call is Alice's alone.
  expect(await world.list(world.other)).toEqual([]);
  expect((items[0]?.options as Bag[]).map((one) => one.id)).toEqual(['allow', 'always', 'deny']);
  expect(await world.approve({ id: items[0]?.id, approved: true, option: 'always' })).toEqual({ answered: true });
  await until(() => world.status(first) === 'completed' && world.status(second) === 'completed', 'both runs completing');
  expect(world.calls).toEqual([{ text: 'hi' }, { text: 'hi' }]);
  const third = await world.press(automation);
  await until(() => world.status(third) === 'completed', 'the next run completing unasked');
});

it('offers no Always where the operator says the tool asks every time', async () => {
  const world = await serving({ people: true, eligible: { 'host/note_it': false } });
  const run = await world.press(await scheduled(world));
  await until(() => (world.runOf(run)?.notes?.['ahpd.call'] as Bag | undefined)?.state === 'asking', 'the ask');
  const [item] = await world.list();
  expect((item?.options as Bag[]).map((one) => one.id)).toEqual(['allow', 'deny']);
  expect(await world.approve({ id: item?.id, approved: true, option: 'always' })).toEqual({ error: `always is not an option of ${String(item?.id)}` });
});

/** A definition that carries one tool call, as a client writes it with no session. */
const carrying = (call: Bag, title = 'written'): Bag => ({
  title, enabled: true, message: { text: 'x' }, triggers: [{ id: 'call', kind: 'oneTime', runAt: '2099-01-01T09:00:00Z' }], _meta: { ahpd: { call } },
});

it('checks a call a client writes into a definition as schedule_tool_call checks one', async () => {
  const world = await serving({ connector: true });
  const create = async (resource: string, call: Bag): Promise<string | undefined> =>
    await world.write({ type: 'automation/createRequested', resource, definition: carrying(call) });
  expect(await create('ahp-automation:/w1', { tool: 'schedule_tool_call', input: {} })).toBe('schedule_tool_call cannot be scheduled');
  expect(await create('ahp-automation:/w2', { tool: 'nothing_here', input: {} })).toBe('nothing_here is not a tool its owner may run with no session, so it cannot be scheduled');
  expect(await create('ahp-automation:/w3', { tool: 'mail_send', input: { to: 'a@b.c' } })).toBe('A scheduled mail_send names connector, the id of one of: acct-1');
  expect(await create('ahp-automation:/w4', { tool: 'mail_send', input: { to: 'a@b.c', connector: 'other' } })).toBe('other is not a mail connector its owner may run mail_send on');
  expect(['/w1', '/w2', '/w3', '/w4'].map((one) => world.automations.get(`ahp-automation:${one}`))).toEqual([undefined, undefined, undefined, undefined]);

  expect(await create('ahp-automation:/ok', { tool: 'mail_send', input: { to: 'a@b.c', connector: 'acct-1' } })).toBeUndefined();
  expect(world.automations.get('ahp-automation:/ok')).toBeDefined();
  // An update that changes the call is checked again, and a refused one leaves the call as it was.
  const changes = { _meta: { ahpd: { call: { tool: 'list_scheduled_tool_calls', input: {} } } } };
  expect(await world.write({ type: 'automation/updateRequested', resource: 'ahp-automation:/ok', changes })).toBe('list_scheduled_tool_calls cannot be scheduled');
  expect(world.automations.get('ahp-automation:/ok')?.definition).toMatchObject({ _meta: { ahpd: { call: { tool: 'mail_send' } } } });

  const sessionOnly = await serving({ sessionOnly: true });
  expect(await sessionOnly.write({ type: 'automation/createRequested', resource: 'ahp-automation:/s', definition: carrying({ tool: 'note_it', input: {} }) }))
    .toBe('note_it is not a tool its owner may run with no session, so it cannot be scheduled');
});

it('refuses a written call from a person who may not mcp:call, who may still write an automation with none', async () => {
  const world = await serving({ people: true, bob: ['automation:read', 'automation:create', 'automation:update'] });
  expect(await world.write({ type: 'automation/createRequested', resource: 'ahp-automation:/bob', definition: carrying({ tool: 'note_it', input: {} }) }, 'other'))
    .toBe('bob may not mcp:call, so an automation they write cannot carry a tool call');
  expect(world.automations.get('ahp-automation:/bob')).toBeUndefined();
  const plain = { title: 'plain', enabled: true, message: { text: 'x' }, triggers: [{ id: 'call', kind: 'oneTime', runAt: '2099-01-01T09:00:00Z' }] };
  expect(await world.write({ type: 'automation/createRequested', resource: 'ahp-automation:/bob-plain', definition: plain }, 'other')).toBeUndefined();
  expect(world.automations.get('ahp-automation:/bob-plain')).toBeDefined();
});

it('lets only the owner set the call of an automation on an update, and anyone who may edit it change the rest', async () => {
  const world = await serving({ people: true });
  expect(await world.write({ type: 'automation/createRequested', resource: 'ahp-automation:/alice', definition: carrying({ tool: 'note_it', input: { text: 'hi' } }) })).toBeUndefined();
  expect(world.automations.get('ahp-automation:/alice')?._meta?.['ahpd.owner']).toBe('user:alice');
  const planted = { _meta: { ahpd: { call: { tool: 'note_it', input: { text: 'planted' } } } } };
  expect(await world.write({ type: 'automation/updateRequested', resource: 'ahp-automation:/alice', changes: planted }, 'other'))
    .toBe('Only the automation\'s owner may set the tool call it runs: ahp-automation:/alice');
  expect(world.automations.get('ahp-automation:/alice')?.definition).toMatchObject({ _meta: { ahpd: { call: { input: { text: 'hi' } } } } });
  // A patch that leaves the call as it was is not about the call.
  expect(await world.write({ type: 'automation/updateRequested', resource: 'ahp-automation:/alice', changes: { title: 'Renamed' } }, 'other')).toBeUndefined();
  expect(world.automations.get('ahp-automation:/alice')?.definition.title).toBe('Renamed');
  expect(await world.write({ type: 'automation/updateRequested', resource: 'ahp-automation:/alice', changes: { _meta: { ahpd: { call: { tool: 'note_it', input: { text: 'again' } } } } } })).toBeUndefined();
  expect(world.automations.get('ahp-automation:/alice')?.definition).toMatchObject({ _meta: { ahpd: { call: { input: { text: 'again' } } } } });
});
