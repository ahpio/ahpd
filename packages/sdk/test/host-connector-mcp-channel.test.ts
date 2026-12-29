/*
 * A session's connectors as MCP servers a client reaches: each connector's
 * page under `connectors://`, and its tools over the session's `mcp://`
 * channel, for every client, whether or not it declared `mcpApps`, and for a
 * session that is not running as for one that is.
 */

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { connectorsChannel } from '../src/connectors/channel.js';
import { createHost } from '../src/host.js';
import { parseConnectorChannel } from '../src/host/mcpchannel.js';
import { memoryEnablement } from '../src/plugins/enablement.js';
import { memorySessions } from '../src/sessions/sessions.js';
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

/** What a host started again keeps of the one before: its folder, its stores and its backend. */
interface Kept {
  dir: string;
  collection: Awaited<ReturnType<Awaited<ReturnType<typeof memoryRecords>>['collection']>>;
  sessions: ReturnType<typeof memorySessions>;
  enablement: ReturnType<typeof memoryEnablement>;
  plain: ReturnType<typeof echo>;
}

async function world(over: Partial<HostOptions> = {}, before?: Kept) {
  ran.splice(0);
  const dir = before?.dir ?? mkdtempSync(join(tmpdir(), 'ahpd-mcpchannel-'));
  if (before === undefined) dirs.push(dir);
  const collection = before?.collection ?? await memoryRecords().collection('connectors', { format: 'json' });
  const sessions = before?.sessions ?? memorySessions();
  const enablement = before?.enablement ?? memoryEnablement();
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
  /** Each session the backend was asked to start or resume. */
  const created: string[] = [];
  const plain = before?.plain ?? echo({ path: dir, pace: 0 });
  const agent: Agent = {
    ...plain,
    provider: 'echo',
    create: (start) => {
      created.push(start.uri);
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
    enablement,
    sessions,
    ...over,
  });
  made = host;
  hosts.push(host);
  // A host started again opens the connectors its store holds, as the daemon does.
  if (before !== undefined) {
    await connectors.openAll();
    await settle();
  }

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
    const resolve = (uri: string) => client.handle({ method: 'resourceResolve', params: { channel: 'ahp-root://', uri } }) as Promise<Bag>;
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
    return { client, start, state, entry, toggle, read, resolve, mcp, approvals, answer, send, config };
  };

  const kept: Kept = { dir, collection, sessions, enablement, plain };
  return { host, put, disable, as, told, audited, kept, created };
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
    // The entry names the page by its format; its id stays the binding value.
    await ana.start('ahp-session:/ana');
    const entry = await ana.entry('ahp-session:/ana', 'connectors://mail/mine');
    expect(entry?.uri).toBe('connectors://mail/mine.json');
    const page = await ana.read('connectors://mail/mine.json');
    expect(page.contentType).toBe('application/json');
    expect(JSON.parse(String(page.data))).toEqual({
      id: 'mine',
      title: 'Work Mail',
      adapter: 'mail',
      adapterTitle: 'Mail',
      account: 'ana@example.com',
      state: 'ready',
      actions: [
        { name: 'mail_send', description: 'Sends one email.', effect: 'write' },
        { name: 'mail_purge', description: 'Removes every email.', effect: 'destructive' },
      ],
    });
    // The plain form a binding names answers the same page.
    expect((await ana.read('connectors://mail/mine')).data).toBe(page.data);
  });

  it('refuses a person who may not read it, as the switches would not list it', async () => {
    const { put, as } = await world();
    await put('mine', 'user:ana');
    const bo = await as('bo');
    await expect(bo.read('connectors://mail/mine')).rejects.toMatchObject({ code: -32009 });
    await expect(bo.read('connectors://mail/mine.json')).rejects.toMatchObject({ code: -32009 });
    const dee = await as('dee');
    await expect(dee.read('connectors://mail/mine.json')).rejects.toMatchObject({ code: -32009 });
    // And one that is not there is refused the same way, so a read tells nothing.
    await expect(bo.read('connectors://mail/gone')).rejects.toMatchObject({ code: -32009 });
    // The root connection reads every one.
    const root = await as('root');
    expect(JSON.parse(String((await root.read('connectors://mail/mine.json')).data))).toMatchObject({ id: 'mine', title: 'mine' });
  });

  it('resolves to a file the size of its page, for whoever may read it, as VS Code stats it before a read', async () => {
    const { put, as } = await world();
    await put('mine', 'user:ana', { title: 'Work Mail' });
    const ana = await as('ana', false);
    const page = await ana.read('connectors://mail/mine.json');
    const resolved = await ana.resolve('connectors://mail/mine.json');
    expect(resolved).toEqual({ uri: 'connectors://mail/mine.json', type: 'file', size: Buffer.byteLength(String(page.data), 'utf8') });

    // Refused as the read is: a person who may not read it, and one that is not there.
    const bo = await as('bo');
    await expect(bo.resolve('connectors://mail/mine.json')).rejects.toMatchObject({ code: -32009 });
    await expect(bo.resolve('connectors://mail/gone.json')).rejects.toMatchObject({ code: -32009 });
    const dee = await as('dee');
    await expect(dee.resolve('connectors://mail/mine.json')).rejects.toMatchObject({ code: -32009 });
    const root = await as('root');
    expect(await root.resolve('connectors://mail/gone.json').catch((error: Bag) => error.code)).toBe(-32008);
    expect((await root.resolve('connectors://mail/mine.json')).type).toBe('file');
  });
});

describe('a connector\'s channel in a session', () => {
  it('is on the entry for every client, whether or not it declared mcpApps, and serves each', async () => {
    const { put, as } = await world();
    await put('mine', 'user:ana');
    const ana = await as('ana');
    await ana.start('ahp-session:/ana');
    const entry = await ana.entry('ahp-session:/ana', 'connectors://mail/mine');
    expect(entry?.mcpApp).toEqual({ capabilities: { serverTools: {} } });
    expect(parseConnectorChannel(channelOf(entry))).toEqual({
      session: 'ahp-session:/ana', adapter: 'mail', id: 'mine', target: 'connectors://mail/mine',
    });

    // VS Code declares no `mcpApps`, and is sent the channel and served its tools all the same.
    const plain = await as('ana', false);
    const seen = await plain.entry('ahp-session:/ana', 'connectors://mail/mine');
    expect(seen?.channel).toBe(entry?.channel);
    expect(seen?.mcpApp).toEqual({ capabilities: { serverTools: {} } });
    expect((await plain.mcp(channelOf(seen), 'tools/list')).tools.map((one: Bag) => one.name)).toEqual(['mail_send', 'mail_purge']);
  });

  it('is said again on a switch to a client that did not declare mcpApps', async () => {
    const { put, as } = await world();
    await put('mine', 'user:ana');
    const ana = await as('ana', false);
    await ana.start('ahp-session:/ana');
    const channel = channelOf(await ana.entry('ahp-session:/ana', 'connectors://mail/mine'));
    await ana.toggle('ahp-session:/ana', 'connectors://mail/mine', [{ kind: 'session', enabled: false }]);
    expect((await ana.entry('ahp-session:/ana', 'connectors://mail/mine'))?.channel).toBeUndefined();
    await ana.toggle('ahp-session:/ana', 'connectors://mail/mine', [{ kind: 'session', enabled: true }]);
    expect((await ana.entry('ahp-session:/ana', 'connectors://mail/mine'))?.channel).toBe(channel);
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

describe('a session that is not running', () => {
  /** A session of Ana's, made on one host and listed by the next, which has not started it. */
  const restarted = async (config: Bag = {}) => {
    const first = await world();
    await first.put('mine', 'user:ana');
    const ana = await first.as('ana');
    await ana.start('ahp-session:/ana', config);
    await ana.send('ahp-session:/ana', 'one');
    hosts.splice(hosts.indexOf(first.host), 1);
    await first.host.close();
    const second = await world({}, first.kept);
    return second;
  };

  it('lists the tools of its connector, with its agent left asleep', async () => {
    const { as, created } = await restarted();
    const ana = await as('ana', false);
    const channel = channelOf(await ana.entry('ahp-session:/ana', 'connectors://mail/mine'));
    expect((await ana.mcp(channel, 'tools/list')).tools.map((one: Bag) => one.name)).toEqual(['mail_send', 'mail_purge']);
    expect(created).toEqual([]);
  });

  it('runs a call as the caller with no agent, by the Allow All its record keeps', async () => {
    const { as, created, audited } = await restarted({ autoApprove: 'autoApprove' });
    const ana = await as('ana', false);
    const channel = channelOf(await ana.entry('ahp-session:/ana', 'connectors://mail/mine'));
    expect(await ana.mcp(channel, 'tools/call', { name: 'mail_send', arguments: { to: 'x' } })).toEqual({ content: [{ type: 'text', text: 'send done' }] });
    expect(ran[0]?.reader).toBe('ana');
    expect(ran[0]?.call?.caller).toEqual({ via: 'channel', owner: 'user:ana', person: 'ana', session: 'ahp-session:/ana' });
    await settle();
    expect(audited.at(-1)).toMatchObject({ via: 'channel', actor: { owner: 'user:ana', person: 'ana' }, session: 'ahp-session:/ana' });
    expect(created).toEqual([]);
  });

  it('asks, and keeps Allow in this Session in its record', async () => {
    const { as, created } = await restarted();
    const ana = await as('ana', false);
    const channel = channelOf(await ana.entry('ahp-session:/ana', 'connectors://mail/mine'));
    const call = ana.mcp(channel, 'tools/call', { name: 'mail_send', arguments: { to: 'x' } });
    await settle();
    const [item] = await ana.approvals();
    expect(item).toMatchObject({ source: 'channel', tool: 'mail_send', session: 'ahp-session:/ana', owner: 'user:ana' });
    await ana.client.handle({ method: 'x-ahpd/approvals/answer', params: { id: item?.id, approved: true, option: 'allow-session' } });
    expect(await call).toEqual({ content: [{ type: 'text', text: 'send done' }] });
    expect(await ana.mcp(channel, 'tools/call', { name: 'mail_send', arguments: { to: 'y' } })).toEqual({ content: [{ type: 'text', text: 'send done' }] });
    expect(await ana.approvals()).toEqual([]);
    expect(created).toEqual([]);
  });

  it('refuses a deny its record keeps, and a person who may not read it', async () => {
    const { as } = await restarted({ autoApprove: 'autoApprove', permissions: { allow: [], deny: ['Mcp(host/mail_send)'] } });
    const ana = await as('ana', false);
    const channel = channelOf(await ana.entry('ahp-session:/ana', 'connectors://mail/mine'));
    await expect(ana.mcp(channel, 'tools/call', { name: 'mail_send', arguments: { to: 'x' } })).rejects.toMatchObject({ code: -32009 });
    // Eve may not read Ana's session; Dee reads it and no connector.
    const eve = await as('eve');
    await expect(eve.mcp(channel, 'tools/list')).rejects.toMatchObject({ code: -32009 });
    const dee = await as('dee');
    await expect(dee.mcp(channel, 'tools/list')).rejects.toMatchObject({ code: -32009 });
    expect(ran).toEqual([]);
  });

  it('answers -32008 for a session this host does not know', async () => {
    const { as, put } = await world();
    await put('mine', 'user:ana');
    const root = await as('root');
    const channel = 'mcp://connectors/' + Buffer.from('ahp-session:/nobody', 'utf8').toString('base64url') + '/mail/mine';
    await expect(root.mcp(channel, 'tools/list')).rejects.toMatchObject({ code: -32008 });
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
