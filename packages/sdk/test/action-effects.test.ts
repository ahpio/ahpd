/*
 * An action says what it does to the world: `read`, `write` or `destructive`.
 * The host turns it into the tool's hints and its `effects`, records it, and
 * asks a person every time before a destructive action runs, unless the
 * operator's `eligibleForAutoApproval` names the tool `true`.
 */

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHost } from '../src/host.js';
import { actionTools, sessionlessActionTools } from '../src/connectors/actions.js';
import { asksByEffect } from '../src/host/permissions.js';
import { ROOT } from '../src/host/channels.js';
import { pluginHost } from '../src/plugins/plugins.js';
import { fileResources } from '../src/resources/resources.js';
import { echo } from '../../../examples/echo/agent.js';
import { clearFolder } from '../../../tools/holders.ts';
import { WAIT_MS } from '../../../tools/wait.ts';
import type { Agent, Start } from '../src/types/agent.js';
import type { Bag } from '../src/types/common.js';
import type { Capability, ServedAdapter } from '../src/types/connectors.js';
import type { HostOptions, ToolCaller } from '../src/types/host.js';
import type { LoaderContext } from '../src/types/plugin.js';
import type { Peer } from '../src/types/rpc.js';
import type { Session } from '../src/types/session.js';

let dir = '';
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'ahpd-effects-')); });
afterEach(() => { clearFolder(dir); });

const action = (name: string, effect?: Capability['effect']): Capability => ({
  type: 'action', name, title: name, description: `${name}.`, input: { type: 'object', properties: {} },
  ...(effect === undefined ? {} : { effect }),
});

const adapter: ServedAdapter = {
  name: 'social',
  title: 'Social',
  description: 'A test adapter.',
  by: 'test',
  schema: { type: 'object' },
  capabilities: [action('list_comments', 'read'), action('reply', 'write'), action('delete_comment', 'destructive'), action('older')],
  open: () => undefined,
  run: async () => 'ok',
};

const host = { bindings: () => ({}), attachmentsDir: () => undefined, principalOf: () => undefined, onProblem: () => {} };

describe('the tool an action becomes', () => {
  it('says read, write or destructive in its hints and its effects, and nothing new without an effect', () => {
    const tools = Object.fromEntries(actionTools({ social: adapter }, async () => 'ok', host).map((one) => [one.definition.name, one]));
    expect(tools['social_list_comments']?.definition.annotations).toMatchObject({ readOnlyHint: true });
    expect(tools['social_list_comments']?.effects).toEqual({ reads: true, network: true });
    expect(tools['social_reply']?.definition.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    expect(tools['social_reply']?.effects).toEqual({ writes: true, network: true });
    expect(tools['social_delete_comment']?.definition.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true });
    expect(tools['social_delete_comment']?.effects).toEqual({ writes: true, network: true, destructive: true });
    // An action that says nothing is the tool it always was.
    expect(tools['social_older']?.definition.annotations).toEqual({ title: 'older', readOnlyHint: false, openWorldHint: true });
    expect(tools['social_older']?.effects).toBeUndefined();
  });

  it('says the same on /mcp', () => {
    const connectors = { refs: () => [{ id: 'acct', adapter: 'social', owner: 'host' as const }], run: async () => 'ok' };
    const tools = Object.fromEntries(sessionlessActionTools({ social: adapter }, connectors, { root: true }, () => {}).map((one) => [one.definition.name, one]));
    expect(tools['social_delete_comment']?.definition.annotations).toMatchObject({ destructiveHint: true });
    expect(tools['social_delete_comment']?.effects).toEqual({ writes: true, network: true, destructive: true });
  });
});

describe('registering an effect', () => {
  const context = (): LoaderContext => ({
    path: dir, paths: [dir], version: '0.0.0', hostName: 'box', configDir: dir,
    log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } as unknown as LoaderContext['log'],
    say: () => {},
  });
  const registering = (capability: Capability) => () => {
    pluginHost('alpha', context()).host.registerAdapter({ ...adapter, capabilities: [capability] });
  };

  it('takes one of the three on an action', () => {
    expect(registering(action('x', 'destructive'))).not.toThrow();
  });

  it('refuses another word, and an effect on a capability that is not an action', () => {
    expect(registering({ ...action('x'), effect: 'delete' as never })).toThrow(/effect.*read, write, destructive/);
    expect(registering({ type: 'command', name: 'x', title: 'x', description: 'x', effect: 'read' })).toThrow(/effect only on an action/);
  });
});

describe('asksByEffect', () => {
  it('asks for a destructive tool unless the rule names it, or its server, true', () => {
    expect(asksByEffect(undefined, 'host/social_delete_comment', true)).toBe(true);
    expect(asksByEffect({}, 'host/social_delete_comment', true)).toBe(true);
    expect(asksByEffect({ 'host/social_delete_comment': true }, 'host/social_delete_comment', true)).toBe(false);
    expect(asksByEffect({ 'host/*': true }, 'host/social_delete_comment', true)).toBe(false);
    expect(asksByEffect({ 'host/*': true, 'host/social_delete_comment': false }, 'host/social_delete_comment', true)).toBe(true);
    expect(asksByEffect(undefined, 'host/social_reply', false)).toBe(false);
  });
});

/** A client keeping every action envelope it was sent. */
const listening = (): Peer & { heard: { channel: string; action: Bag }[] } => {
  const heard: { channel: string; action: Bag }[] = [];
  return {
    heard,
    send: () => {},
    notify: (method, params) => { if (method === 'action') heard.push(params as { channel: string; action: Bag }); },
    request: async () => ({}),
    answered: () => {},
    close: () => {},
  };
};

const settle = async (times = 8): Promise<void> => {
  for (let i = 0; i < times; i++) await new Promise((done) => { setTimeout(done, 0); });
};

/** The echo backend, asking about one call of `tool` in each turn. */
const asking = (tool: string): Agent => {
  const base = echo({ path: dir, pace: 50 });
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
          start.emit('chat', { type: 'chat/toolCallStart', turnId, toolCallId, toolName: tool, displayName: tool });
          start.emit('chat', { type: 'chat/toolCallReady', turnId, toolCallId, invocationMessage: 'Run it', toolInput: '{}', confirmationTitle: 'Run it?' });
        },
        confirm: () => true,
      };
    },
  };
};

/** The options of the question a session's turn puts about `tool`. */
const optionsFor = async (tool: string, over: Partial<HostOptions> = {}): Promise<unknown> => {
  const made = createHost({
    path: dir, agents: [asking(tool)], resources: fileResources(),
    adapters: { social: adapter },
    connectors: { refs: () => [{ id: 'acct', adapter: 'social', owner: 'host' }], run: async () => 'ok' },
    ...over,
  });
  try {
    const p = listening();
    const client = made.accept(p);
    await client.handle({ method: 'initialize', params: { clientId: 'window', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
    const session = 'ahp-session:/one';
    await client.handle({ method: 'createSession', params: { channel: session, provider: 'echo', config: { connectors: { work: 'connectors://social/acct' } } } });
    const chat = ((await client.handle({ method: 'subscribe', params: { channel: session } })) as { snapshot: { state: { defaultChat: string } } }).snapshot.state.defaultChat;
    await client.handle({ method: 'subscribe', params: { channel: chat } });
    // Allow the tool in the session, which a destructive action's question still outranks.
    await client.handle({ method: 'dispatchAction', params: { channel: session, action: { type: 'session/configChanged', config: { permissions: { allow: [tool], deny: [] } } } } });
    await settle();
    await client.handle({ method: 'dispatchAction', params: { channel: chat, action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { text: 'go', origin: { kind: 'user' } } } } });
    const end = Date.now() + WAIT_MS;
    while (Date.now() < end && !p.heard.some((one) => one.action.type === 'chat/toolCallReady')) await settle(1);
    await settle();
    const ready = p.heard.find((one) => one.action.type === 'chat/toolCallReady')?.action;
    return ready?.confirmed === 'not-needed' ? 'ran' : ready?.options;
  } finally {
    await made.close();
  }
};

const ONCE = [
  { id: 'allow-once', label: 'Allow Once', kind: 'approve' },
  { id: 'skip', label: 'Skip', kind: 'deny', group: 2 },
];

describe('a destructive action in a session', () => {
  it('asks with Allow Once and Skip alone, whatever the session allows', async () => {
    expect(await optionsFor('social_delete_comment')).toEqual(ONCE);
  });

  it('runs as any tool once the operator names it true', async () => {
    expect(await optionsFor('social_delete_comment', { eligibleForAutoApproval: { 'host/social_delete_comment': true } })).toBe('ran');
  });

  it('leaves a write action to the session\'s own approvals', async () => {
    expect(await optionsFor('social_reply')).toBe('ran');
  });
});

describe('an action with no session where a session would ask', () => {
  /** Run one action tool with no session, and answer what it said or the error. */
  const calling = async (tool: string, over: Partial<HostOptions> = {}, caller: ToolCaller = { root: true, via: 'plugin', plugin: 'flow' }): Promise<string> => {
    const ran: string[] = [];
    const made = createHost({
      path: dir, agents: [echo({ path: dir, pace: 0 })],
      adapters: { social: adapter },
      connectors: { refs: () => [{ id: 'acct', adapter: 'social', owner: 'host' }], run: async (_id, _reader, name) => { ran.push(name); return 'ok'; } },
      ...over,
    });
    try {
      const found = made.sessionlessTools(caller).find((one) => one.definition.name === tool);
      if (found?.run === undefined) throw new Error(`no ${tool}`);
      try {
        await found.run({});
        return ran.length === 1 ? 'ran' : 'did not run';
      } catch (error) {
        expect(ran).toEqual([]);
        return error instanceof Error ? error.message : String(error);
      }
    } finally {
      await made.close();
    }
  };

  it('runs at /mcp whatever the setting and the rule say', async () => {
    const mcp: ToolCaller = { root: true };
    expect(await calling('social_reply', { eligibleForAutoApproval: { 'host/social_reply': false } }, mcp)).toBe('ran');
    expect(await calling('social_delete_comment', {}, mcp)).toBe('ran');
    expect(await calling('social_delete_comment', { sessionlessActionAsks: 'refuse' }, mcp)).toBe('ran');
  });

  it('runs a plugin\'s call as before where sessionlessActionAsks is run', async () => {
    expect(await calling('social_reply', { sessionlessActionAsks: 'run', eligibleForAutoApproval: { 'host/social_reply': false } })).toBe('ran');
    expect(await calling('social_delete_comment', { sessionlessActionAsks: 'run' })).toBe('ran');
  });

  it('fails a plugin\'s call at once where it would ask and waits for nobody', async () => {
    const made = createHost({
      path: dir, agents: [echo({ path: dir, pace: 0 })],
      adapters: { social: adapter },
      connectors: { refs: () => [{ id: 'acct', adapter: 'social', owner: 'host' }], run: async () => 'ok' },
    });
    try {
      const found = made.sessionlessTools({ root: true, via: 'plugin', plugin: 'flow' }).find((one) => one.definition.name === 'social_delete_comment');
      await expect(found?.run?.({}, { wait: 0 })).rejects.toThrow('social_delete_comment needs its owner\'s answer, and this call waits for none');
    } finally {
      await made.close();
    }
  });

  it('refuses where sessionlessActionAsks is refuse, naming why', async () => {
    const refusing = { sessionlessActionAsks: 'refuse' } as const;
    expect(await calling('social_reply', { ...refusing, eligibleForAutoApproval: { 'host/social_reply': false } }))
      .toContain('eligibleForAutoApproval names host/social_reply');
    expect(await calling('social_delete_comment', refusing)).toContain('social_delete_comment is destructive and asks every time');
    // What a session would not ask about still runs.
    expect(await calling('social_reply', refusing)).toBe('ran');
    expect(await calling('social_delete_comment', { ...refusing, eligibleForAutoApproval: { 'host/social_delete_comment': true } })).toBe('ran');
  });

  it('runs under managedRules handed, where the host checks no managed rule', async () => {
    expect(await calling('social_delete_comment', { sessionlessActionAsks: 'refuse', managedRules: 'handed' })).toBe('ran');
  });
});

describe('a plugin\'s call that asks its owner', () => {
  /** A host whose plugin call of `tool` waits, and a client to list and answer it. */
  const world = async (over: Partial<HostOptions> = {}) => {
    const ran: string[] = [];
    const made = createHost({
      path: dir, agents: [echo({ path: dir, pace: 0 })],
      adapters: { social: adapter },
      connectors: { refs: () => [{ id: 'acct', adapter: 'social', owner: 'host' }], run: async (_id, _reader, name) => { ran.push(name); return 'ok'; } },
      ...over,
    });
    const p = listening();
    const client = made.accept(p);
    await client.handle({ method: 'initialize', params: { clientId: 'window', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
    const list = async (): Promise<Bag[]> => ((await client.handle({ method: 'x-ahpd/approvals/list', params: {} })) as { items: Bag[] }).items;
    const answer = async (params: Bag): Promise<unknown> => await client.handle({ method: 'x-ahpd/approvals/answer', params });
    const call = (tool: string, facts: Parameters<NonNullable<ReturnType<typeof made.sessionlessTools>[number]['run']>>[1] = {}): Promise<string> => {
      const found = made.sessionlessTools({ root: true, via: 'plugin', plugin: 'flow' }).find((one) => one.definition.name === tool);
      if (found?.run === undefined) throw new Error(`no ${tool}`);
      return Promise.resolve(found.run({ connector: 'acct' }, facts));
    };
    return { made, ran, list, answer, call };
  };

  it('waits on the host\'s list by default, and runs once its owner allows it', async () => {
    const one = await world();
    try {
      const said: boolean[] = [];
      const running = one.call('social_delete_comment', { waiting: (now) => { said.push(now); } });
      await settle();
      const items = await one.list();
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({ kind: 'tool', source: 'plugin', plugin: 'flow', tool: 'social_delete_comment', connector: 'acct', input: '{"connector":"acct"}' });
      expect(one.ran).toEqual([]);
      expect(await one.answer({ id: items[0]?.id, approved: true })).toEqual({ answered: true });
      expect(await running).toBe('ok');
      expect(one.ran).toEqual(['delete_comment']);
      expect(said).toEqual([true, false]);
      expect(await one.list()).toEqual([]);
    } finally {
      await one.made.close();
    }
  });

  it('fails when its owner refuses it, and is withdrawn when its caller stops waiting', async () => {
    const one = await world();
    try {
      const refused = one.call('social_delete_comment');
      await settle();
      const [item] = await one.list();
      await one.answer({ id: item?.id, approved: false });
      await expect(refused).rejects.toThrow('The owner refused social_delete_comment');
      const stop = new AbortController();
      const stopped = one.call('social_delete_comment', { signal: stop.signal });
      await settle();
      const [next] = await one.list();
      stop.abort();
      await expect(stopped).rejects.toThrow('social_delete_comment was withdrawn: its caller stopped waiting');
      expect(await one.list()).toEqual([]);
      await expect(one.answer({ id: next?.id, approved: true })).rejects.toThrow(`${String(next?.id)} no longer waits: it was withdrawn`);
      expect(one.ran).toEqual([]);
    } finally {
      await one.made.close();
    }
  });

  it('runs what a session would not ask about without asking', async () => {
    const one = await world();
    try {
      expect(await one.call('social_reply')).toBe('ok');
      expect(await one.list()).toEqual([]);
    } finally {
      await one.made.close();
    }
  });
});
