/*
 * A session's connectors as MCP servers a client reaches: each connector's
 * page under `connectors://`, and its tools over the session's `mcp://`
 * channel, for a client that declared `mcpApps`.
 */

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { connectorsChannel } from '../src/connectors/channel.js';
import { createHost } from '../src/host.js';
import { parseConnectorChannel } from '../src/host/mcpchannel.js';
import { memoryEnablement } from '../src/plugins/enablement.js';
import { memoryRecords } from '../src/resources/records.js';
import { holds } from '../src/access/users.js';
import { echo } from '../../../examples/echo/agent.js';
import { clearFolder } from '../../../tools/holders.ts';
import { settle } from './support/host.js';
import { RECORD } from './users-gate-helpers.js';
import type { Agent } from '../src/types/agent.js';
import type { AuditRecord } from '../src/types/audit.js';
import type { ActionCall, ServedAdapter } from '../src/types/connectors.js';
import type { HostOptions } from '../src/types/host.js';
import type { Peer } from '../src/types/rpc.js';
import type { Grant, Principal, Users } from '../src/types/users.js';

type Bag = Record<string, any>;

const dirs: string[] = [];
const hosts: ReturnType<typeof createHost>[] = [];
afterEach(async () => {
  for (const one of hosts.splice(0)) await one.close();
  for (const one of dirs.splice(0)) clearFolder(one);
});

const peer = (): Peer => ({ send: () => {}, notify: () => {}, request: async () => ({}), answered: () => {}, close: () => {} });

/** What a person may do here: sessions, connectors, their approvals, and a call of a tool. */
const PERSON: Grant[] = ['session:*', 'chat:*', 'agent:*', 'connector:list', 'mcp:call', 'approval:answer'] as Grant[];

const people: Record<string, { grants: Grant[] }> = {
  ana: { grants: PERSON },
  bo: { grants: PERSON },
  // Reads connectors and sessions, and may not call a tool.
  cy: { grants: ['session:*', 'chat:*', 'agent:*', 'connector:list', 'approval:answer'] as Grant[] },
  // Reads sessions, and no connector.
  dee: { grants: ['session:*', 'chat:*', 'agent:*', 'mcp:call'] as Grant[] },
  // Answers in her own sessions alone: no `session:others`.
  eve: { grants: ['session:read', 'session:write', 'session:create', 'chat:*', 'agent:*', 'connector:list', 'mcp:call', 'approval:answer'] as Grant[] },
};

const directory = (): Users => ({
  resource: RECORD,
  verify: async (token) => {
    const one = people[token];
    if (one === undefined) return undefined;
    const held = new Set<string>(one.grants);
    return { id: token, roles: ['r'], can: (grant: Grant) => holds(held, grant) };
  },
  list: async () => [],
  grantsOfRoles: async () => [],
  grantsOfPerson: async () => undefined,
  add: async () => {},
  roles: async () => [],
  addRole: async () => {},
  removeRole: async () => false,
  teams: async () => [],
  projects: async () => [],
  addTeam: async () => {},
  addProject: async () => {},
  removeTeam: async () => false,
  removeProject: async () => false,
  remove: async () => false,
  mint: async () => '',
});

/** Each call the adapter ran: as whom, with what. */
const ran: { reader?: string; input: Bag; call?: ActionCall }[] = [];

const adapter: ServedAdapter = {
  name: 'mail',
  title: 'Mail',
  description: 'Sends email through one account.',
  by: 'test',
  schema: { type: 'object', properties: {} },
  capabilities: [
    {
      type: 'action',
      name: 'send',
      title: 'Send',
      description: 'Sends one email.',
      effect: 'write',
      input: { type: 'object', properties: { to: { type: 'string' } }, required: ['to'] },
    },
    {
      type: 'action',
      name: 'purge',
      title: 'Purge',
      description: 'Removes every email.',
      effect: 'destructive',
      input: { type: 'object', properties: {} },
    },
  ],
  open: () => undefined,
  check: async (connector) => ({
    result: 'ok',
    ...(typeof connector.config.account === 'string' ? { account: connector.config.account } : {}),
  }),
  run: async (_connector, action, input, call) => {
    ran.push({ input, ...(call === undefined ? {} : { call }) });
    if (input.to === 'nobody') throw new Error('no such address');
    return `${action} done`;
  },
};

async function world(over: Partial<HostOptions> = {}) {
  ran.splice(0);
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-mcpchannel-'));
  dirs.push(dir);
  const collection = await memoryRecords().collection('connectors', { format: 'json' });
  const audited: AuditRecord[] = [];
  let made: ReturnType<typeof createHost> | undefined;
  const connectors = connectorsChannel({
    collection,
    adapters: () => ({ mail: adapter }),
    vault: () => ({ get: async () => undefined, set: async () => {}, delete: async () => false, list: async () => [] }),
    check: () => undefined,
    onProblem: () => undefined,
    onRefs: () => { made?.connectorsMoved(); },
    audit: () => ({ append: async (record) => { audited.push(record); }, list: async () => ({ records: [] }) }),
  });
  /** The reader each call ran as, read where the channel hands it over. */
  const run = async (id: string, reader: Principal | undefined, action: string, input: Record<string, unknown>, call?: ActionCall) => {
    const answer = await connectors.run(id, reader, action, input, call);
    const last = ran.at(-1);
    if (last !== undefined && reader !== undefined) last.reader = reader.id;
    return answer;
  };
  const told: string[][] = [];
  const plain = echo({ path: dir, pace: 0 });
  const agent: Agent = {
    ...plain,
    provider: 'echo',
    create: (start) => {
      const session = plain.create(start);
      return {
        ...session,
        sendMessage: (turnId, text, from, attachments, options) => {
          told.push(options?.instructions?.() ?? []);
          return session.sendMessage(turnId, text, from, attachments, options);
        },
      };
    },
  };
  const host = createHost({
    path: dir,
    agents: [agent],
    users: directory(),
    adapters: { mail: adapter },
    connectors: { refs: () => connectors.refs(), run, supports: connectors.supports },
    enablement: memoryEnablement(),
    ...over,
  });
  made = host;
  hosts.push(host);

  const put = async (id: string, owner: string, extra: Bag = {}) => {
    await connectors.methods['x-ahpd/connectors/put']!.handle({ id, adapter: 'mail', owner, config: {}, ...extra }, undefined, 'daemon');
    await settle();
  };
  const disable = async (id: string) => {
    await connectors.methods['x-ahpd/connectors/disable']!.handle({ id }, undefined, 'daemon');
    await settle();
  };

  /** A connection signed in as `who`, that declares `mcpApps` unless `apps` is false. */
  const as = async (who: string | 'root', apps = true) => {
    const client = who === 'root' ? host.accept(peer(), undefined, true) : host.accept(peer());
    await client.handle({
      method: 'initialize',
      params: {
        clientId: `c-${who}-${String(apps)}`, protocolVersions: ['0.9.0'], initialSubscriptions: ['ahp-root://'],
        ...(apps ? { capabilities: { mcpApps: {} } } : {}),
      },
    });
    if (who !== 'root') await client.handle({ method: 'authenticate', params: { channel: 'ahp-root://', resource: RECORD.resource, token: who } });
    const start = async (uri: string, config: Bag = {}) => {
      await client.handle({ method: 'createSession', params: { channel: uri, provider: 'echo', config } });
      await settle();
    };
    const state = async (uri: string): Promise<Bag> =>
      ((await client.handle({ method: 'subscribe', params: { channel: uri } })) as { snapshot: { state: Bag } }).snapshot.state;
    const entry = async (uri: string, id: string): Promise<Bag | undefined> =>
      ((await state(uri)).customizations ?? []).find((one: Bag) => one.id === id);
    const toggle = async (uri: string, id: string, enablement: Bag[]) => {
      await client.handle({ method: 'dispatchAction', params: { channel: uri, action: { type: 'session/customizationToggled', id, enablement } } });
      await settle();
    };
    const read = (uri: string) => client.handle({ method: 'resourceRead', params: { channel: 'ahp-root://', uri } }) as Promise<Bag>;
    const mcp = (channel: string, method: string, params: Bag = {}) => client.handle({ method, params: { ...params, channel } }) as Promise<Bag>;
    const approvals = async (): Promise<Bag[]> =>
      ((await client.handle({ method: 'x-ahpd/approvals/list', params: {} })) as { items: Bag[] }).items;
    const answer = (id: string, approved: boolean) => client.handle({ method: 'x-ahpd/approvals/answer', params: { id, approved } });
    const send = async (uri: string, text: string) => {
      const chat = String((await state(uri)).defaultChat);
      await client.handle({
        method: 'dispatchAction',
        params: { channel: chat, action: { type: 'chat/turnStarted', turnId: `t-${String(Math.random())}`, startedAt: new Date().toISOString(), message: { origin: { kind: 'user' }, text } } },
      });
      await settle();
    };
    const config = async (uri: string, change: Bag) => {
      await client.handle({ method: 'dispatchAction', params: { channel: uri, action: { type: 'session/configChanged', config: change } } });
      await settle();
    };
    return { client, start, state, entry, toggle, read, mcp, approvals, answer, send, config };
  };

  return { host, put, disable, as, told, audited };
}

/** The channel an entry carries, which these cases expect to be there. */
const channelOf = (entry: Bag | undefined): string => {
  expect(typeof entry?.channel).toBe('string');
  return String(entry?.channel);
};

describe('a read of a connector', () => {
  it('answers a page to a person who may read it', async () => {
    const { put, as } = await world();
    await put('mine', 'user:ana', { title: 'Work Mail', config: { account: 'ana@example.com' } });
    const ana = await as('ana');
    const page = await ana.read('connectors://mail/mine');
    expect(page.contentType).toBe('text/markdown');
    expect(page.data).toContain('# Work Mail');
    expect(page.data).toContain('- Adapter: Mail (mail)');
    expect(page.data).toContain('- Account: ana@example.com');
    expect(page.data).toContain('- State: ready');
    expect(page.data).toContain('| `mail_send` | Sends one email. | write |');
    expect(page.data).toContain('| `mail_purge` | Removes every email. | destructive |');
  });

  it('refuses a person who may not read it, as the switches would not list it', async () => {
    const { put, as } = await world();
    await put('mine', 'user:ana');
    const bo = await as('bo');
    await expect(bo.read('connectors://mail/mine')).rejects.toMatchObject({ code: -32009 });
    const dee = await as('dee');
    await expect(dee.read('connectors://mail/mine')).rejects.toMatchObject({ code: -32009 });
    // And one that is not there is refused the same way, so a read tells nothing.
    await expect(bo.read('connectors://mail/gone')).rejects.toMatchObject({ code: -32009 });
    // The root connection reads every one.
    const root = await as('root');
    expect((await root.read('connectors://mail/mine')).data).toContain('# mine');
  });
});

describe('a connector\'s channel in a session', () => {
  it('is on the entry for a client that declared mcpApps, and on no other', async () => {
    const { put, as } = await world();
    await put('mine', 'user:ana');
    const ana = await as('ana');
    await ana.start('ahp-session:/ana');
    const entry = await ana.entry('ahp-session:/ana', 'connectors://mail/mine');
    expect(entry?.mcpApp).toEqual({ capabilities: { serverTools: {} } });
    expect(parseConnectorChannel(channelOf(entry))).toEqual({
      session: 'ahp-session:/ana', adapter: 'mail', id: 'mine', target: 'connectors://mail/mine',
    });

    const plain = await as('ana', false);
    const seen = await plain.entry('ahp-session:/ana', 'connectors://mail/mine');
    expect(seen).toBeDefined();
    expect(seen?.channel).toBeUndefined();
    expect(seen?.mcpApp).toBeUndefined();
    // And a client that did not declare it is not served the channel.
    await expect(plain.mcp(channelOf(entry), 'tools/list')).rejects.toMatchObject({ code: -32601 });
  });

  it('is absent while the connector is not ready, and while it is off in the session', async () => {
    const { put, disable, as } = await world();
    await put('mine', 'user:ana');
    await put('off', 'user:ana');
    await disable('off');
    const ana = await as('ana');
    await ana.start('ahp-session:/ana');
    const off = await ana.entry('ahp-session:/ana', 'connectors://mail/off');
    expect(off?.state).toEqual({ kind: 'stopped' });
    expect(off?.channel).toBeUndefined();

    const channel = channelOf(await ana.entry('ahp-session:/ana', 'connectors://mail/mine'));
    await ana.toggle('ahp-session:/ana', 'connectors://mail/mine', [{ kind: 'session', enabled: false }]);
    expect((await ana.entry('ahp-session:/ana', 'connectors://mail/mine'))?.channel).toBeUndefined();
    await expect(ana.mcp(channel, 'tools/list')).rejects.toMatchObject({ code: -32008 });
    await expect(ana.mcp(channel, 'tools/call', { name: 'mail_send', arguments: { to: 'x' } })).rejects.toMatchObject({ code: -32008 });
    expect(ran).toEqual([]);

    await ana.toggle('ahp-session:/ana', 'connectors://mail/mine', [{ kind: 'session', enabled: true }]);
    expect((await ana.entry('ahp-session:/ana', 'connectors://mail/mine'))?.channel).toBe(channel);
  });

  it('answers -32601 for a method no capability serves', async () => {
    const { put, as } = await world();
    await put('mine', 'user:ana');
    const ana = await as('ana');
    await ana.start('ahp-session:/ana');
    const channel = channelOf(await ana.entry('ahp-session:/ana', 'connectors://mail/mine'));
    for (const method of ['initialize', 'resources/list', 'resources/read', 'logging/setLevel', 'sampling/createMessage']) {
      await expect(ana.mcp(channel, method)).rejects.toMatchObject({ code: -32601 });
    }
  });

  it('lists the connector\'s action tools, as the agent is offered them for this one connector', async () => {
    const { put, as } = await world();
    await put('mine', 'user:ana');
    await put('other', 'user:ana');
    const ana = await as('ana');
    await ana.start('ahp-session:/ana');
    const channel = channelOf(await ana.entry('ahp-session:/ana', 'connectors://mail/mine'));
    const { tools } = await ana.mcp(channel, 'tools/list');
    expect(tools).toEqual([
      {
        name: 'mail_send',
        title: 'Send',
        description: 'Sends one email.',
        inputSchema: { type: 'object', properties: { to: { type: 'string' } }, required: ['to'] },
        annotations: { title: 'Send', openWorldHint: true, readOnlyHint: false, destructiveHint: false },
      },
      {
        name: 'mail_purge',
        title: 'Purge',
        description: 'Removes every email.',
        inputSchema: { type: 'object', properties: {}, required: [] },
        annotations: { title: 'Purge', openWorldHint: true, readOnlyHint: false, destructiveHint: true },
      },
    ]);
  });

  it('refuses a person who may not read the session, or the connector', async () => {
    const { put, as } = await world();
    await put('mine', 'user:ana');
    await put('shared', 'host');
    const root = await as('root');
    await root.start('ahp-session:/root');
    const ana = await as('ana');
    await ana.start('ahp-session:/ana');
    const channel = channelOf(await ana.entry('ahp-session:/ana', 'connectors://mail/mine'));
    // Dee reads sessions and no connector.
    const dee = await as('dee');
    await expect(dee.mcp(channel, 'tools/list')).rejects.toMatchObject({ code: -32009 });
    // Bo reads every session and the host's connectors, and not Ana's.
    const bo = await as('bo');
    await expect(bo.mcp(channel, 'tools/list')).rejects.toMatchObject({ code: -32009 });
    const rootChannel = channelOf(await root.entry('ahp-session:/root', 'connectors://mail/mine'));
    await expect(bo.mcp(rootChannel, 'tools/call', { name: 'mail_send', arguments: { to: 'x' } })).rejects.toMatchObject({ code: -32009 });
    expect(ran).toEqual([]);
  });
});

describe('a call over the channel', () => {
  it('needs mcp:call', async () => {
    const { put, as } = await world();
    await put('shared', 'host');
    const cy = await as('cy');
    await cy.start('ahp-session:/cy', { autoApprove: 'autoApprove' });
    const channel = channelOf(await cy.entry('ahp-session:/cy', 'connectors://mail/shared'));
    expect((await cy.mcp(channel, 'tools/list')).tools).toHaveLength(2);
    await expect(cy.mcp(channel, 'tools/call', { name: 'mail_send', arguments: { to: 'x' } })).rejects.toMatchObject({ code: -32009 });
    expect(ran).toEqual([]);
  });

  it('runs where the session\'s Allow All lets the agent\'s call run, as the caller, and keeps the caller and session in the audit', async () => {
    const { put, as, audited } = await world();
    await put('mine', 'user:ana');
    const ana = await as('ana');
    await ana.start('ahp-session:/ana', { autoApprove: 'autoApprove' });
    const channel = channelOf(await ana.entry('ahp-session:/ana', 'connectors://mail/mine'));
    const result = await ana.mcp(channel, 'tools/call', { name: 'mail_send', arguments: { to: 'bo@example.com', connector: 'elsewhere' } });
    expect(result).toEqual({ content: [{ type: 'text', text: 'send done' }] });
    expect(ran).toHaveLength(1);
    expect(ran[0]?.reader).toBe('ana');
    // The channel is one connector's, so the arguments name none.
    expect(ran[0]?.input).toEqual({ to: 'bo@example.com' });
    expect(ran[0]?.call?.caller).toEqual({ via: 'channel', owner: 'user:ana', person: 'ana', session: 'ahp-session:/ana' });
    await settle();
    expect(audited.at(-1)).toMatchObject({ ok: true, action: 'send', via: 'channel', actor: { owner: 'user:ana', person: 'ana' }, session: 'ahp-session:/ana' });

    // A failure of the action is the tool's answer, not a refusal.
    const failed = await ana.mcp(channel, 'tools/call', { name: 'mail_send', arguments: { to: 'nobody' } });
    expect(failed).toMatchObject({ isError: true, content: [{ type: 'text', text: expect.stringContaining('no such address') }] });
    await expect(ana.mcp(channel, 'tools/call', { name: 'mail_nothing', arguments: {} })).rejects.toMatchObject({ code: -32602 });
  });

  it('asks on the approvals list alone where the agent\'s call would ask, with the options its confirmation offers', async () => {
    const { put, as } = await world();
    await put('mine', 'user:ana');
    const ana = await as('ana');
    await ana.start('ahp-session:/ana');
    const channel = channelOf(await ana.entry('ahp-session:/ana', 'connectors://mail/mine'));
    const call = ana.mcp(channel, 'tools/call', { name: 'mail_send', arguments: { to: 'x' } });
    await settle();
    const [item] = await ana.approvals();
    expect(item).toMatchObject({ source: 'channel', tool: 'mail_send', session: 'ahp-session:/ana', owner: 'user:ana', connector: 'mine' });
    expect(item?.options).toEqual([
      { id: 'allow-once', label: 'Allow Once', kind: 'approve' },
      { id: 'allow-session', label: 'Allow in this Session', kind: 'approve' },
      { id: 'skip', label: 'Skip', kind: 'deny' },
    ]);
    // Nothing waits in the chat: no turn holds the call.
    expect((await ana.state('ahp-session:/ana')).inputNeeded ?? []).toEqual([]);
    expect(ran).toEqual([]);
    await ana.client.handle({ method: 'x-ahpd/approvals/answer', params: { id: item?.id, approved: true, option: 'allow-once' } });
    expect(await call).toEqual({ content: [{ type: 'text', text: 'send done' }] });

    // Skip refuses.
    const refused = ana.mcp(channel, 'tools/call', { name: 'mail_send', arguments: { to: 'y' } });
    await settle();
    const [next] = await ana.approvals();
    await ana.client.handle({ method: 'x-ahpd/approvals/answer', params: { id: next?.id, approved: true, option: 'skip' } });
    await expect(refused).rejects.toMatchObject({ code: -32009 });
    expect(ran).toHaveLength(1);
  });

  it('keeps Allow in this Session as the chat keeps it, so the next call runs with no question', async () => {
    const { put, as } = await world();
    await put('mine', 'user:ana');
    const ana = await as('ana');
    await ana.start('ahp-session:/ana');
    const channel = channelOf(await ana.entry('ahp-session:/ana', 'connectors://mail/mine'));
    const call = ana.mcp(channel, 'tools/call', { name: 'mail_send', arguments: { to: 'x' } });
    await settle();
    const [item] = await ana.approvals();
    await ana.client.handle({ method: 'x-ahpd/approvals/answer', params: { id: item?.id, approved: true, option: 'allow-session' } });
    await call;
    await settle();
    expect((await ana.state('ahp-session:/ana')).config?.values?.permissions ?? (await ana.state('ahp-session:/ana')).config?.permissions)
      .toMatchObject({ allow: ['mail_send'] });
    expect(await ana.mcp(channel, 'tools/call', { name: 'mail_send', arguments: { to: 'y' } })).toEqual({ content: [{ type: 'text', text: 'send done' }] });
    expect(await ana.approvals()).toEqual([]);
    expect(ran).toHaveLength(2);
  });

  it('asks every time for a destructive action, whatever Allow All says, with no grant to keep', async () => {
    const { put, as } = await world();
    await put('mine', 'user:ana');
    const ana = await as('ana');
    await ana.start('ahp-session:/ana', { autoApprove: 'autoApprove' });
    const channel = channelOf(await ana.entry('ahp-session:/ana', 'connectors://mail/mine'));
    const call = ana.mcp(channel, 'tools/call', { name: 'mail_purge', arguments: {} });
    await settle();
    const [item] = await ana.approvals();
    expect(item).toMatchObject({ source: 'channel', tool: 'mail_purge' });
    expect(item?.options.map((one: Bag) => one.id)).toEqual(['allow-once', 'skip']);
    await ana.client.handle({ method: 'x-ahpd/approvals/answer', params: { id: item?.id, approved: true, option: 'allow-once' } });
    expect(await call).toEqual({ content: [{ type: 'text', text: 'purge done' }] });
  });

  it('runs with no question where the operator names the tool true, and refuses where a rule denies it', async () => {
    const { put, as } = await world({ eligibleForAutoApproval: { 'host/mail_purge': true } });
    await put('mine', 'user:ana');
    const ana = await as('ana');
    await ana.start('ahp-session:/ana', { autoApprove: 'autoApprove', permissions: { allow: [], deny: ['Mcp(host/mail_send)'] } });
    const channel = channelOf(await ana.entry('ahp-session:/ana', 'connectors://mail/mine'));
    expect(await ana.mcp(channel, 'tools/call', { name: 'mail_purge', arguments: {} })).toEqual({ content: [{ type: 'text', text: 'purge done' }] });
    await expect(ana.mcp(channel, 'tools/call', { name: 'mail_send', arguments: { to: 'x' } })).rejects.toMatchObject({ code: -32009 });
    expect(ran).toHaveLength(1);
  });

  it('is answered by whoever answers in the session, and still runs as the caller', async () => {
    const { put, as, audited } = await world();
    await put('shared', 'host');
    const ana = await as('ana');
    await ana.start('ahp-session:/ana', { autoApprove: 'autoApprove' });
    const channel = channelOf(await ana.entry('ahp-session:/ana', 'connectors://mail/shared'));
    const eve = await as('eve');
    const bo = await as('bo');
    // Bo is no owner, so the session's Allow All does not answer his call.
    const call = bo.mcp(channel, 'tools/call', { name: 'mail_send', arguments: { to: 'x' } });
    await settle();
    // The session's owner sees it, and so does Bo, who may answer in every session; Eve may not.
    const [item] = await ana.approvals();
    expect(item).toMatchObject({ source: 'channel', owner: 'user:ana', session: 'ahp-session:/ana' });
    expect((await bo.approvals()).map((one) => one.id)).toEqual([item?.id]);
    expect(await eve.approvals()).toEqual([]);
    await expect(eve.client.handle({ method: 'x-ahpd/approvals/answer', params: { id: item?.id, approved: true, option: 'allow-once' } })).rejects.toBeDefined();
    await ana.client.handle({ method: 'x-ahpd/approvals/answer', params: { id: item?.id, approved: true, option: 'allow-once' } });
    await call;
    expect(ran[0]?.reader).toBe('bo');
    expect(ran[0]?.call?.caller).toEqual({ via: 'channel', owner: 'user:bo', person: 'bo', session: 'ahp-session:/ana' });
    await settle();
    expect(audited.at(-1)).toMatchObject({ via: 'channel', actor: { owner: 'user:bo', person: 'bo' }, session: 'ahp-session:/ana' });
  });
});

describe('the agent hears of a call', () => {
  it('only where connectorCallNotes is on, by the tool\'s name alone', async () => {
    for (const on of [false, true]) {
      const { put, as, told } = await world({ connectorCallNotes: on });
      await put('mine', 'user:ana');
      const ana = await as('ana');
      await ana.start('ahp-session:/ana', { autoApprove: 'autoApprove' });
      await ana.send('ahp-session:/ana', 'one');
      const channel = channelOf(await ana.entry('ahp-session:/ana', 'connectors://mail/mine'));
      await ana.mcp(channel, 'tools/call', { name: 'mail_send', arguments: { to: 'secret@example.com' } });
      await ana.send('ahp-session:/ana', 'two');
      await ana.send('ahp-session:/ana', 'three');
      const notes = told.map((one) => one.filter((line) => line.includes('called')));
      expect(notes).toEqual(on
        ? [[], ['A person called the connector tool mail_send in this session.'], []]
        : [[], [], []]);
      expect(told.flat().some((line) => line.includes('secret@example.com'))).toBe(false);
    }
  });
});
