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
import { invokeOperation, OPERATION_COMMAND } from '../src/kinds/operations.js';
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

/** A peer that keeps each notification it is sent in `heard`. */
const peer = (heard: Bag[] = []): Peer => ({
  send: () => {},
  notify: (method: string, params?: unknown) => { heard.push({ method, params }); },
  request: async () => ({}),
  answered: () => {},
  close: () => {},
});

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
  // Updates connectors as well: `connector:put`.
  gus: { grants: [...PERSON, 'connector:put'] as Grant[] },
  // An admin: every grant.
  ada: { grants: ['*:*'] as Grant[] },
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
  schema: { type: 'object', properties: { account: { type: 'string' }, key: { type: 'string', secret: true } }, required: ['account'] },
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
  // A connector whose config names `only` runs that one action.
  actions: (connector) => (typeof connector.config.only === 'string' ? [connector.config.only] : undefined),
  run: async (_connector, action, input, call) => {
    ran.push({ input, ...(call === undefined ? {} : { call }) });
    if (input.to === 'nobody') throw new Error('no such address');
    return `${action} done`;
  },
};

/** Each config an adapter of three required secrets was opened with. */
const opened: Bag[] = [];

/** Like Instagram: three required secret fields, and an open that needs each. */
const insta: ServedAdapter = {
  name: 'insta',
  title: 'Insta',
  description: 'Three secrets, each required.',
  by: 'test',
  schema: {
    type: 'object',
    properties: {
      account: { type: 'string' },
      token: { type: 'string', secret: true },
      appSecret: { type: 'string', secret: true },
      verifyToken: { type: 'string', secret: true },
    },
    required: ['token', 'appSecret', 'verifyToken'],
  },
  capabilities: [{ type: 'action', name: 'post', title: 'Post', description: 'Posts.', effect: 'write', input: { type: 'object', properties: {} } }],
  open: (connector) => {
    for (const field of ['token', 'appSecret', 'verifyToken']) {
      if (typeof connector.config[field] !== 'string' || connector.config[field] === '') throw new Error(`connector ${connector.id}.${field} is required`);
    }
    opened.push({ ...connector.config });
    return undefined;
  },
  check: async () => ({ result: 'ok' }),
  run: async () => 'posted',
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
  /** The vault, by name. */
  const secrets = new Map<string, string>();
  /** Each change the vault was asked to make. */
  const vaultLog: string[] = [];
  let made: ReturnType<typeof createHost> | undefined;
  const connectors = connectorsChannel({
    collection,
    adapters: () => ({ mail: adapter, insta }),
    vault: () => ({
      get: async (name: string) => secrets.get(name),
      set: async (name: string, value: string) => { vaultLog.push(`set ${name}`); secrets.set(name, value); },
      delete: async (name: string) => { vaultLog.push(`delete ${name}`); return secrets.delete(name); },
      list: async () => [...secrets.keys()],
    }),
    check: () => undefined,
    // The owner a reference is asked of, as the directory knows them.
    principalOf: async (owner) => directory().verify(owner.slice('user:'.length)),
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
  const options: HostOptions = {
    path: dir,
    agents: [agent],
    users: directory(),
    adapters: { mail: adapter, insta },
    connectors: { refs: () => connectors.refs(), run, supports: connectors.supports, settings: connectors.settings },
    // The command a client runs `connector/update` through, as the daemon serves it.
    methods: {
      [OPERATION_COMMAND]: {
        by: 'ahpd',
        name: OPERATION_COMMAND,
        method: invokeOperation({ channels: () => ({ [connectors.operations.uri]: connectors.operations }), check: () => undefined }),
      },
    },
    enablement,
    sessions,
    ...over,
  };
  const host = createHost(options);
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
    const heard: Bag[] = [];
    const client = who === 'root' ? host.accept(peer(heard), undefined, true) : host.accept(peer(heard));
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
    /** A save as VS Code's file system sends one: the whole text, as UTF-8, with no `ifMatch`. */
    const write = (uri: string, data: string, extra: Bag = {}) =>
      client.handle({ method: 'resourceWrite', params: { channel: 'ahp-root://', uri, data, encoding: 'utf-8', ...extra } }) as Promise<Bag>;
    /** `connector/update` as the CLI and ahpw run it. */
    const update = (id: string, input: Bag) =>
      client.handle({ method: OPERATION_COMMAND, params: { channel: 'x-ahpd-connectors://', operationId: 'connector/update', target: { id }, input } }) as Promise<Bag>;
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
    /** The `list_changed` notifications this connection was sent, by channel. */
    const listChanged = (): string[] => heard
      .filter((one) => one.method === 'notifications/tools/list_changed')
      .map((one) => String(one.params?.channel));
    return { client, heard, listChanged, start, state, entry, toggle, read, resolve, write, update, mcp, approvals, answer, send, config };
  };

  const kept: Kept = { dir, collection, sessions, enablement, plain };
  return { host, options, put, disable, as, told, audited, kept, created, collection, secrets, vaultLog, connectors };
}

/** The channel an entry carries, which these cases expect to be there. */
const channelOf = (entry: Bag | undefined): string => {
  expect(typeof entry?.channel).toBe('string');
  return String(entry?.channel);
};

describe('a read of a connector', () => {
  it('answers its settings file to a person who may read it, keyed by the entry\'s name, a secret as its reference', async () => {
    const { put, as, secrets } = await world();
    await put('mine', 'user:ana', { title: 'Work Mail', tags: ['work'], sessionDefault: 'off', config: { account: 'ana@example.com', key: 'sk-1' } });
    // The value went to the vault, and the record holds its reference.
    expect([...secrets.values()]).toEqual(['sk-1']);
    const ana = await as('ana');
    // The entry names the page by its format; its id stays the binding value.
    await ana.start('ahp-session:/ana');
    const entry = await ana.entry('ahp-session:/ana', 'connectors://mail/mine');
    expect(entry?.uri).toBe('connectors://mail/mine.json');
    // The name is the id, which never changes; a client draws the display name.
    expect(entry?.name).toBe('mine');
    expect(entry?._meta?.['vscode.mcpServerDisplayName']).toBe('Work Mail · ana@example.com');
    const page = await ana.read('connectors://mail/mine.json');
    expect(page.contentType).toBe('application/json');
    // Under `servers.<id>`, the entry's name, which VS Code's Edit Configuration looks up,
    // in the shape `connector/create` and `--from-file` take. No actions.
    expect(JSON.parse(String(page.data))).toEqual({
      servers: {
        mine: {
          id: 'mine',
          adapter: 'mail',
          owner: 'user:ana',
          title: 'Work Mail',
          tags: ['work'],
          sessionDefault: 'off',
          config: { account: 'ana@example.com', key: { $secret: 'user:ana/connector/mine/key' } },
        },
      },
    });
    expect(String(page.data)).not.toContain('sk-1');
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
    expect(JSON.parse(String((await root.read('connectors://mail/mine.json')).data))).toEqual({
      servers: { mine: { id: 'mine', adapter: 'mail', owner: 'user:ana', config: {} } },
    });
  });

  it('resolves to a file the size of its page, for whoever may read it, as VS Code stats it before a read', async () => {
    const { put, as } = await world();
    await put('mine', 'user:ana', { title: 'Work Mail' });
    const ana = await as('ana', false);
    const page = await ana.read('connectors://mail/mine.json');
    const resolved = await ana.resolve('connectors://mail/mine.json');
    expect(resolved).toMatchObject({ uri: 'connectors://mail/mine.json', type: 'file', size: Buffer.byteLength(String(page.data), 'utf8') });
    // A version of its text for `ifMatch`, and no time, so VS Code never finds it newer.
    expect(typeof resolved.etag).toBe('string');
    expect(resolved.mtime).toBeUndefined();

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

describe('a save of a connector\'s settings file', () => {
  const URI = 'connectors://mail/mine.json';
  /** The one server a file holds, and its name. */
  const serverOf = (text: string): [string, Bag] => Object.entries(JSON.parse(text).servers as Bag)[0] as [string, Bag];
  /** The file with its one server changed by `change`. */
  const edited = (text: string, change: (body: Bag) => Bag, name?: string): string => {
    const [was, body] = serverOf(text);
    return `${JSON.stringify({ servers: { [name ?? was]: change(body) } }, undefined, 2)}\n`;
  };

  it('runs as VS Code saves: resolve, a UTF-8 write with no ifMatch, resolve, and the file reads what was saved', async () => {
    const { put, as, collection } = await world();
    await put('mine', 'user:gus', { title: 'Work Mail', config: { account: 'gus@example.com', key: 'sk-1' } });
    const gus = await as('gus', false);
    await gus.start('ahp-session:/gus');
    const opened = String((await gus.read(URI)).data);
    // The stat VS Code's file service makes before a write.
    const before = await gus.resolve(URI);
    expect(before.size).toBe(Buffer.byteLength(opened, 'utf8'));
    const saved = edited(opened, (body) => ({ ...body, title: 'Home Mail', sessionDefault: 'off', config: { ...body.config, account: 'home@example.com' } }));
    expect(await gus.write(URI, saved)).toEqual({});
    await settle();
    // The record changed as `connector/update` changes it; the secret stays.
    const record = await collection.get('mine');
    expect(record).toMatchObject({ title: 'Home Mail', sessionDefault: 'off', config: { account: 'home@example.com', key: { $secret: 'user:gus/connector/mine/key' } } });
    // The stat after it: the size of the file as it reads now, with its new name.
    const after = await gus.resolve(URI);
    const now = String((await gus.read(URI)).data);
    expect(after.size).toBe(Buffer.byteLength(now, 'utf8'));
    expect(after.etag).not.toBe(before.etag);
    expect(after.mtime).toBeUndefined();
    const [name, body] = serverOf(now);
    // A new title moves the display name alone: the key and the entry's name stay the id.
    expect(name).toBe('mine');
    expect(body).toMatchObject({ title: 'Home Mail', sessionDefault: 'off' });
    const entry = await gus.entry('ahp-session:/gus', 'connectors://mail/mine');
    expect(entry?.name).toBe('mine');
    expect(entry?._meta?.['vscode.mcpServerDisplayName']).toBe('Home Mail · home@example.com');
    // Saved again unchanged, it is taken, as a save of a file nobody edited is.
    expect(await gus.write(URI, now)).toEqual({});
    // An `ifMatch` is read against the file as it is now.
    await expect(gus.write(URI, now, { ifMatch: before.etag })).rejects.toMatchObject({ code: -32011 });
    expect(await gus.write(URI, now, { ifMatch: (await gus.resolve(URI)).etag })).toEqual({});
    // Base64, as the protocol lets a client send it.
    const base64 = edited(now, (one) => ({ ...one, title: 'Mail' }));
    expect(await gus.write(URI, Buffer.from(base64, 'utf8').toString('base64'), { encoding: 'base64' })).toEqual({});
    expect((await collection.get('mine'))?.title).toBe('Mail');
  });

  it('is refused to a person who may read the connector and may not update it, as connector/update refuses them', async () => {
    const { put, as, collection } = await world();
    await put('shared', 'host', { title: 'Shared' });
    const bo = await as('bo');
    const text = String((await bo.read('connectors://mail/shared.json')).data);
    await expect(bo.write('connectors://mail/shared.json', edited(text, (body) => ({ ...body, title: 'Mine now' }))))
      .rejects.toMatchObject({ code: -32009 });
    expect((await collection.get('shared'))?.title).toBe('Shared');
    // One who may not read it is refused too, and one that is not there.
    const dee = await as('dee');
    await expect(dee.write('connectors://mail/shared.json', text)).rejects.toMatchObject({ code: -32009 });
    const gus = await as('gus');
    await expect(gus.write('connectors://mail/gone.json', text)).rejects.toMatchObject({ code: -32008 });
  });

  it('refuses a secret\'s value typed into the file, and keeps a reference left as it was', async () => {
    const { put, as, collection, secrets } = await world();
    await put('mine', 'user:gus', { config: { account: 'gus@example.com', key: 'sk-1' } });
    const gus = await as('gus');
    const text = String((await gus.read(URI)).data);
    const typed = gus.write(URI, edited(text, (body) => ({ ...body, config: { ...body.config, key: 'sk-2' } })));
    await expect(typed).rejects.toMatchObject({ code: -32602 });
    await expect(typed).rejects.toThrow(/config\.key is a secret.*ahpd vault set <name>, and write \{ "\$secret": "<name>" \}/u);
    // The reference as the file showed it passes, and the vault keeps its value.
    expect(await gus.write(URI, edited(text, (body) => ({ ...body, title: 'Renamed' })))).toEqual({});
    expect(await collection.get('mine')).toMatchObject({ title: 'Renamed', config: { key: { $secret: 'user:gus/connector/mine/key' } } });
    expect(secrets.get('user:gus/connector/mine/key')).toBe('sk-1');
  });

  it('takes a new reference to a secret the person may read in the vault, as connector/update does, and refuses one they may not', async () => {
    const { put, as, collection, secrets } = await world();
    secrets.set('user:gus/mail', 'sk-gus');
    secrets.set('user:ana/mail', 'sk-ana');
    secrets.set('host:mail', 'sk-host');
    await put('mine', 'user:gus', { config: { account: 'gus@example.com', key: 'sk-1' } });
    const gus = await as('gus');
    const text = String((await gus.read(URI)).data);
    const naming = (name: string) => edited(text, (body) => ({ ...body, config: { ...body.config, key: { $secret: name } } }));
    // Another person's secret, and a host secret without config:read: refused, saying why.
    await expect(gus.write(URI, naming('user:ana/mail'))).rejects.toThrow(/config\.key names user:ana\/mail, a secret gus may not read in the vault: user:ana\/mail is ana's own secret/u);
    await expect(gus.write(URI, naming('host:mail'))).rejects.toThrow(/may not read in the vault: it takes config:read/u);
    expect((await collection.get('mine'))?.config).toMatchObject({ key: { $secret: 'user:gus/connector/mine/key' } });
    // Their own: taken, and the connector's own secret it replaced leaves the vault.
    expect(await gus.write(URI, naming('user:gus/mail'))).toEqual({});
    expect((await collection.get('mine'))?.config).toMatchObject({ key: { $secret: 'user:gus/mail' } });
    expect(secrets.has('user:gus/connector/mine/key')).toBe(false);
    // The same rule on connector/update as the CLI and ahpw run it.
    await expect(gus.update('mine', { config: { key: { $secret: 'user:ana/mail' } } })).rejects.toThrow(/may not read in the vault/u);
    // An admin, on a host connector, names what the vault shows them: a host
    // secret. Another person's stays theirs, as `ahpd vault list` keeps it.
    await put('shared', 'host', { config: { account: 'host@example.com' } });
    const ada = await as('ada');
    const shared = String((await ada.read('connectors://mail/shared.json')).data);
    const sharedNaming = (name: string) => edited(shared, (body) => ({ ...body, config: { ...body.config, key: { $secret: name } } }));
    expect(await ada.write('connectors://mail/shared.json', sharedNaming('host:mail'))).toEqual({});
    expect((await collection.get('shared'))?.config).toMatchObject({ key: { $secret: 'host:mail' } });
    await expect(ada.write('connectors://mail/shared.json', sharedNaming('user:ana/mail'))).rejects.toThrow(/user:ana\/mail is ana's own secret/u);
    // A host connector takes a host secret alone, whoever saves it.
    secrets.set('user:ada/mail', 'sk-ada');
    await expect(ada.write('connectors://mail/shared.json', sharedNaming('user:ada/mail')))
      .rejects.toThrow(/config\.key names user:ada\/mail, a secret the host, which owns this connector, may not read in the vault: a host connector takes a host: secret alone/u);
    // The root connection is not asked as a person, and the owner still is.
    const root = await as('root');
    expect(await root.write(URI, naming('user:gus/mail'))).toEqual({});
    await expect(root.write(URI, naming('user:ana/mail')))
      .rejects.toThrow(/a secret user:gus, who owns this connector, may not read in the vault: user:ana\/mail is ana's own secret/u);
    expect((await collection.get('mine'))?.config).toMatchObject({ key: { $secret: 'user:gus/mail' } });
  });

  it('asks a reference of the new owner where the update moves the connector', async () => {
    const { put, as, collection, secrets } = await world();
    secrets.set('user:gus/mail', 'sk-gus');
    secrets.set('user:ana/mail', 'sk-ana');
    await put('mine', 'user:gus', { config: { account: 'gus@example.com', key: 'sk-1' } });
    const root = await as('root');
    const text = String((await root.read(URI)).data);
    const moved = (name: string) => edited(text, (body) => ({ ...body, owner: 'user:ana', config: { ...body.config, key: { $secret: name } } }));
    await expect(root.write(URI, moved('user:gus/mail'))).rejects.toThrow(/a secret user:ana, who owns this connector, may not read/u);
    expect((await collection.get('mine'))?.owner).toBe('user:gus');
    expect(await root.write(URI, moved('user:ana/mail'))).toEqual({});
    expect(await collection.get('mine')).toMatchObject({ owner: 'user:ana', config: { key: { $secret: 'user:ana/mail' } } });
  });

  it('clears what the file leaves out, refuses a required field left out, and leaves connector/update partial', async () => {
    const { put, as, collection, secrets } = await world();
    await put('mine', 'user:gus', { title: 'Work Mail', tags: ['work'], sessionDefault: 'off', config: { account: 'gus@example.com', key: 'sk-1', extra: 'x' } });
    const gus = await as('gus');
    const text = String((await gus.read(URI)).data);
    // A required config field left out: refused by name, and nothing changes.
    await expect(gus.write(URI, edited(text, (body) => ({ ...body, config: { key: body.config.key, extra: 'x' } }))))
      .rejects.toThrow(/config\.account is required/u);
    await expect(gus.write(URI, edited(text, ({ owner: _owner, ...body }) => body))).rejects.toThrow(/owner is required/u);
    expect((await collection.get('mine'))?.title).toBe('Work Mail');
    // A config field, the secret, the title, the tags and the default left out: cleared.
    expect(await gus.write(URI, edited(text, (body) => ({ id: body.id, adapter: body.adapter, owner: body.owner, config: { account: 'gus@example.com' } })))).toEqual({});
    const record = await collection.get('mine');
    expect(record?.config).toEqual({ account: 'gus@example.com' });
    expect(record?.title).toBeUndefined();
    expect(record?.tags).toBeUndefined();
    expect(record?.sessionDefault).toBeUndefined();
    expect(secrets.has('user:gus/connector/mine/key')).toBe(false);
    // connector/update keeps every value it is not sent, as the CLI's update does.
    await gus.update('mine', { config: { extra: 'y' } });
    await gus.update('mine', { title: 'Again' });
    expect(await collection.get('mine')).toMatchObject({ title: 'Again', config: { account: 'gus@example.com', extra: 'y' } });
  });

  it('refuses a changed id or adapter, a key no connector has, and a file of another shape, each saying why', async () => {
    const { put, as, collection } = await world();
    await put('mine', 'user:gus', { title: 'Work Mail', config: { account: 'gus@example.com' } });
    const gus = await as('gus');
    const text = String((await gus.read(URI)).data);
    await expect(gus.write(URI, edited(text, (body) => ({ ...body, id: 'yours' })))).rejects.toThrow(/id stays mine/u);
    await expect(gus.write(URI, edited(text, (body) => ({ ...body, adapter: 'chat' })))).rejects.toThrow(/adapter stays mail.*create one from chat/u);
    await expect(gus.write(URI, edited(text, (body) => ({ ...body, state: 'ready' })))).rejects.toThrow(/state is not a field of a connector; the file takes id, adapter, owner, title, tags, sessionDefault, config/u);
    await expect(gus.write(URI, '{ "title": "Bare" }')).rejects.toThrow(/holds one key, servers/u);
    await expect(gus.write(URI, '{ "servers": {} }')).rejects.toThrow(/this one connector/u);
    await expect(gus.write(URI, '{ "servers": ')).rejects.toThrow(/not JSON/u);
    // The update's own checks stand: a title is a string.
    await expect(gus.write(URI, edited(text, (body) => ({ ...body, title: 7 })))).rejects.toThrow(/title as a string/u);
    // A file written in part is refused: it is read whole.
    await expect(gus.write(URI, text, { mode: 'append' })).rejects.toThrow(/written whole/u);
    // The key is the id, and another is refused, saying which.
    await expect(gus.write(URI, edited(text, (body) => ({ ...body, title: 'Kept' }), 'Work Mail · gus@example.com')))
      .rejects.toThrow(/servers holds this one connector under its id, mine, which never changes; found Work Mail · gus@example.com/u);
    expect(await gus.write(URI, edited(text, (body) => ({ ...body, title: 'Kept' }), 'mine'))).toEqual({});
    expect((await collection.get('mine'))?.title).toBe('Kept');
  });
});

describe('a save that changes nothing', () => {
  const SECRETS = { token: 'tok', appSecret: 'app', verifyToken: 'ver' };
  /** A connector of three secrets, stored as its own references, as a live one is. */
  const stored = async (owner: string) => {
    const made = await world();
    await made.connectors.methods['x-ahpd/connectors/put']!.handle({ id: 'softest', adapter: 'insta', owner, config: { account: 'a', ...SECRETS } }, undefined, 'daemon');
    await settle();
    const scope = owner === 'host' ? 'host:' : `${owner}/`;
    for (const field of Object.keys(SECRETS)) {
      expect((await made.collection.get('softest'))?.config).toMatchObject({ [field]: { $secret: `${scope}connector/softest/${field}` } });
    }
    made.vaultLog.splice(0);
    opened.splice(0);
    return { ...made, scope };
  };
  const held = (made: Awaited<ReturnType<typeof stored>>) =>
    Object.fromEntries(Object.keys(SECRETS).map((field) => [field, made.secrets.get(`${made.scope}connector/softest/${field}`)]));

  for (const [owner, who] of [['host', 'root'], ['host', 'ada'], ['user:gus', 'gus']] as const) {
    it(`keeps every secret of a ${owner} connector when ${who} saves in VS Code its file as it read it, and writes nothing to the vault`, async () => {
      const made = await stored(owner);
      const client = await made.as(who);
      const uri = 'connectors://insta/softest.json';
      const text = String((await client.read(uri)).data);
      await client.resolve(uri);
      expect(await client.write(uri, text)).toEqual({});
      await client.resolve(uri);
      expect(made.vaultLog).toEqual([]);
      expect(held(made)).toEqual(SECRETS);
      // The connector opened again with every secret.
      expect(opened.at(-1)).toMatchObject(SECRETS);
      expect(String((await client.read(uri)).data)).toBe(text);
      // And `<set>` or "" in a secret field keeps it too.
      const kept = JSON.parse(text);
      const body = Object.values(kept.servers as Bag)[0] as Bag;
      body.config = { ...body.config, token: '<set>', appSecret: '' };
      // A typed value is refused, so those two are said as the update says them.
      await expect(client.write(uri, JSON.stringify(kept))).rejects.toThrow(/is a secret/u);
      expect(held(made)).toEqual(SECRETS);
    });
  }

  it('keeps every secret when connector/update is sent the record unchanged, without replace', async () => {
    const made = await stored('user:gus');
    const gus = await made.as('gus');
    await gus.update('softest', { title: 'Renamed' });
    const record = await made.collection.get('softest');
    await gus.update('softest', { config: record?.config });
    await gus.update('softest', { config: { token: '', appSecret: '<set>' } });
    expect(made.vaultLog).toEqual([]);
    expect(held(made)).toEqual(SECRETS);
    expect(opened.at(-1)).toMatchObject(SECRETS);
  });

  it('loses no secret when the update fails to open the connector', async () => {
    const made = await stored('user:gus');
    const gus = await made.as('gus');
    made.secrets.set('user:gus/other', 'x');
    // A new reference for token whose value the adapter refuses to open with.
    made.secrets.set('user:gus/empty', '');
    const text = String((await gus.read('connectors://insta/softest.json')).data);
    const doc = JSON.parse(text);
    const body = Object.values(doc.servers as Bag)[0] as Bag;
    body.config = { ...body.config, token: { $secret: 'user:gus/empty' } };
    await expect(gus.write('connectors://insta/softest.json', JSON.stringify(doc))).rejects.toThrow(/could not open it/u);
    // The secret the reference replaced is still in the vault.
    expect(held(made)).toEqual(SECRETS);
  });
});

describe('a connector\'s channel in a session', () => {
  it('is on the entry for every client, whether or not it declared mcpApps, and serves each', async () => {
    const { put, as } = await world();
    await put('mine', 'user:ana');
    const ana = await as('ana');
    await ana.start('ahp-session:/ana');
    const entry = await ana.entry('ahp-session:/ana', 'connectors://mail/mine');
    expect(entry?.mcpApp).toEqual({ capabilities: { serverTools: { listChanged: true } } });
    expect(parseConnectorChannel(channelOf(entry))).toEqual({
      session: 'ahp-session:/ana', adapter: 'mail', id: 'mine', target: 'connectors://mail/mine',
    });

    // VS Code declares no `mcpApps`, and is sent the channel and served its tools all the same.
    const plain = await as('ana', false);
    const seen = await plain.entry('ahp-session:/ana', 'connectors://mail/mine');
    expect(seen?.channel).toBe(entry?.channel);
    expect(seen?.mcpApp).toEqual({ capabilities: { serverTools: { listChanged: true } } });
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

describe('a channel\'s tool list that moves', () => {
  const S = 'ahp-session:/ana';
  const T = 'connectors://mail/mine';
  const names = (answer: Bag): string[] => answer.tools.map((one: Bag) => one.name);

  it('is said on the channel when the config, a switch or the state moves what tools/list answers', async () => {
    const { put, disable, as } = await world();
    await put('mine', 'user:ana');
    const ana = await as('ana');
    await ana.start(S);
    const channel = channelOf(await ana.entry(S, T));
    expect(ana.listChanged()).toEqual([]);

    // Its config now offers one action of two.
    await put('mine', 'user:ana', { config: { only: 'send' } });
    expect(ana.listChanged()).toEqual([channel]);
    expect(names(await ana.mcp(channel, 'tools/list'))).toEqual(['mail_send']);

    // Off in the session, and on again.
    await ana.toggle(S, T, [{ kind: 'session', enabled: false }]);
    expect(ana.listChanged()).toEqual([channel, channel]);
    await ana.toggle(S, T, [{ kind: 'session', enabled: true }]);
    expect(ana.listChanged()).toEqual([channel, channel, channel]);

    // No longer ready.
    await disable('mine');
    expect(ana.listChanged()).toEqual([channel, channel, channel, channel]);
    expect(ana.heard.find((one) => one.method === 'notifications/tools/list_changed')?.params).toEqual({ channel });
  });

  it('is said when a plugin reload moves the adapter\'s actions', async () => {
    const { host, options, put, as } = await world();
    await put('mine', 'user:ana');
    const ana = await as('ana');
    await ana.start(S);
    const channel = channelOf(await ana.entry(S, T));
    const fewer: ServedAdapter = { ...adapter, capabilities: adapter.capabilities.filter((one) => one.name !== 'purge') };
    expect(host.replace({ ...options, adapters: { mail: fewer, insta } })).toBeUndefined();
    await settle();
    expect(ana.listChanged()).toEqual([channel]);
    expect(names(await ana.mcp(channel, 'tools/list'))).toEqual(['mail_send']);
  });

  it('is not said where tools/list answers as it did', async () => {
    const { put, as } = await world();
    await put('mine', 'user:ana');
    const ana = await as('ana');
    await ana.start(S);
    channelOf(await ana.entry(S, T));
    // A new title, the same config again, and a connector listed for the first time.
    await put('mine', 'user:ana', { title: 'Work Mail' });
    expect((await ana.entry(S, T))?._meta?.['vscode.mcpServerDisplayName']).toBe('Work Mail');
    await put('mine', 'user:ana', { title: 'Work Mail' });
    await put('other', 'user:ana');
    expect(ana.listChanged()).toEqual([]);
  });

  it('is said only to a connection on the session that may read the connector', async () => {
    const { put, as } = await world();
    await put('mine', 'user:ana');
    const ana = await as('ana');
    await ana.start(S);
    const channel = channelOf(await ana.entry(S, T));
    const root = await as('root');
    await root.state(S);
    // Bo reads every session, and not Ana's connector; Dee reads no connector.
    const bo = await as('bo');
    await bo.state(S);
    const dee = await as('dee');
    await dee.state(S);
    // Ana again, on a connection not subscribed to the session.
    const away = await as('ana', false);

    await put('mine', 'user:ana', { config: { only: 'send' } });
    expect(ana.listChanged()).toEqual([channel]);
    expect(root.listChanged()).toEqual([channel]);
    expect(bo.listChanged()).toEqual([]);
    expect(dee.listChanged()).toEqual([]);
    expect(away.listChanged()).toEqual([]);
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

  it('runs with no question where the session\'s agent adds an allow rule for the action', async () => {
    const plain = echo({ path: mkdtempSync(join(tmpdir(), 'ahpd-mcpchannel-agent-')), pace: 0 });
    const { put, as } = await world({ agents: [{ ...plain, provider: 'echo', permissionRules: () => ({ allow: ['Mcp(host/mail_send)'] }) }] });
    await put('mine', 'user:ana');
    const ana = await as('ana');
    await ana.start('ahp-session:/ana');
    const channel = channelOf(await ana.entry('ahp-session:/ana', 'connectors://mail/mine'));
    expect(await ana.mcp(channel, 'tools/call', { name: 'mail_send', arguments: { to: 'x' } })).toEqual({ content: [{ type: 'text', text: 'send done' }] });
    expect(await ana.approvals()).toEqual([]);
    // Nothing of it is kept in the session's own permissions.
    expect((await ana.state('ahp-session:/ana')).config?.values?.permissions).toBeUndefined();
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
