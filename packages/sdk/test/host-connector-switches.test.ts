/*
 * A session's connectors, each an MCP server customization with a switch.
 *
 * Every connector the session's owner may read is listed in the session's
 * customizations, on by default; a connector that is on is bound under an
 * alias, so its action tools are offered. A switch turns one on or off in this
 * session, its folder, or every session, while the session runs.
 */

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { connectorsChannel } from '../src/connectors/channel.js';
import { createHost } from '../src/host.js';
import { uriOf } from '../src/resources/fileuri.js';
import { memoryEnablement } from '../src/plugins/enablement.js';
import { foldHostOptions, pluginHost } from '../src/plugins/plugins.js';
import { memoryRecords } from '../src/resources/records.js';
import { holds } from '../src/access/users.js';
import { sdkVersion } from '../src/version.js';
import { loggerOf } from '../src/log.js';
import { echo } from '../../../examples/echo/agent.js';
import { clearFolder } from '../../../tools/holders.ts';
import { settle } from './support/host.js';
import { RECORD } from './users-gate-helpers.js';
import type { Agent } from '../src/types/agent.js';
import type { ServedAdapter } from '../src/types/connectors.js';
import type { HostOptions } from '../src/types/host.js';
import type { Contribution, LoaderContext } from '../src/types/plugin.js';
import type { Peer } from '../src/types/rpc.js';
import type { Grant, Users } from '../src/types/users.js';

type Bag = Record<string, any>;

const dirs: string[] = [];
const hosts: ReturnType<typeof createHost>[] = [];
afterEach(async () => {
  for (const one of hosts.splice(0)) await one.close();
  for (const one of dirs.splice(0)) clearFolder(one);
});

/** A peer that hears nothing. */
const peer = (): Peer => ({ send: () => {}, notify: () => {}, request: async () => ({}), answered: () => {}, close: () => {} });

/** What a person may do here: start and configure sessions, and read connectors. */
const PERSON: Grant[] = ['session:*', 'chat:*', 'agent:*', 'connector:list'] as Grant[];

/** The people of these cases, and the teams each is on. */
const people: Record<string, { grants: Grant[]; memberships?: string[] }> = {
  ana: { grants: PERSON },
  bo: { grants: PERSON, memberships: ['ops'] },
  cy: { grants: ['session:*', 'agent:*'] as Grant[] },
};

/** A directory of `people`, whose token is the person's id. */
const directory = (): Users => ({
  resource: RECORD,
  verify: async (token) => {
    const one = people[token];
    if (one === undefined) return undefined;
    const held = new Set<string>(one.grants);
    return { id: token, roles: ['r'], can: (grant: Grant) => holds(held, grant), ...(one.memberships === undefined ? {} : { memberships: one.memberships }) };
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

/** The context a plugin is handed, without a daemon. */
const context = (dir: string): LoaderContext => ({
  path: dir, paths: [dir], version: sdkVersion(), hostName: 'test', configDir: dir, log: loggerOf(() => {}), say: () => {},
});

/** One adapter with one action, and its icon. */
const adapter: ServedAdapter = {
  name: 'mail',
  title: 'Mail',
  description: 'Sends email through one account.',
  by: 'test',
  schema: { type: 'object', properties: {} },
  icons: [{ src: 'data:image/png;base64,AA==' }],
  capabilities: [{
    type: 'action',
    name: 'send',
    title: 'Send',
    description: 'Sends one email.',
    input: { type: 'object', properties: { to: { type: 'string' } }, required: ['to'] },
  }],
  open: () => undefined,
  // A config with `runs: false` runs none of the adapter's actions, as an adapter's `actions` says.
  actions: (connector) => (connector.config.runs === false ? [] : ['send']),
  // The account a test names in the config, as a real adapter reads it from its service.
  check: async (connector) => ({
    result: 'ok',
    ...(typeof connector.config.account === 'string' ? { account: connector.config.account } : {}),
  }),
  run: async () => 'sent',
};

/** An adapter with no action, such as a sign-in for a model: a connector of it has no tool to give. */
const login: ServedAdapter = {
  name: 'login',
  title: 'Login',
  description: 'Signs in to a service, and runs nothing.',
  by: 'test',
  schema: { type: 'object', properties: {} },
  capabilities: [{ type: 'view', name: 'main', title: 'Account', description: 'The account it signed in as.' }],
  open: () => undefined,
};

/**
 * A host with people, one adapter, and the connectors channel over memory.
 *
 * `told` holds the instructions each turn was handed.
 */
async function world(over: Partial<HostOptions> = {}, contribution?: Contribution) {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-switches-'));
  dirs.push(dir);
  const collection = await memoryRecords().collection('connectors', { format: 'json' });
  let made: ReturnType<typeof createHost> | undefined;
  const connectors = connectorsChannel({
    collection,
    adapters: () => ({ mail: adapter, login }),
    vault: () => ({ get: async () => undefined, set: async () => {}, delete: async () => false, list: async () => [] }),
    check: () => undefined,
    onProblem: () => undefined,
    onRefs: () => { made?.connectorsMoved(); },
  });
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
  const base: HostOptions = {
    path: dir,
    agents: [agent],
    users: directory(),
    adapters: { mail: adapter, login },
    connectors: { refs: () => connectors.refs(), run: connectors.run, supports: connectors.supports },
    enablement: memoryEnablement(),
    ...over,
  };
  const host = createHost(contribution === undefined ? base : foldHostOptions(base, [contribution]).options);
  made = host;
  hosts.push(host);

  const put = async (id: string, owner: string, extra: Bag = {}) => {
    await connectors.methods['x-ahpd/connectors/put']!.handle({ id, adapter: 'mail', owner, config: {}, ...extra }, undefined, 'daemon');
    await settle();
  };
  const remove = async (id: string) => {
    await connectors.methods['x-ahpd/connectors/remove']!.handle({ id }, undefined, 'daemon');
    await settle();
  };

  /** A connection signed in as `who`, or the root one. */
  const as = async (who: string | 'root') => {
    const client = who === 'root' ? host.accept(peer(), undefined, true) : host.accept(peer());
    await client.handle({ method: 'initialize', params: { clientId: `c-${who}`, protocolVersions: ['0.9.0'], initialSubscriptions: ['ahp-root://'] } });
    if (who !== 'root') await client.handle({ method: 'authenticate', params: { channel: 'ahp-root://', resource: RECORD.resource, token: who } });
    /** Start a session, optionally with a binding map and a folder. */
    const start = async (uri: string, config: Bag = {}, workingDirectory?: string) => {
      await client.handle({
        method: 'createSession',
        params: { channel: uri, provider: 'echo', config, ...(workingDirectory === undefined ? {} : { workingDirectories: [uriOf(workingDirectory)] }) },
      });
      await settle();
    };
    /** The session's state as a new subscription reads it. */
    const state = async (uri: string): Promise<Bag> =>
      ((await client.handle({ method: 'subscribe', params: { channel: uri } })) as { snapshot: { state: Bag } }).snapshot.state;
    /** The session's connector customizations. */
    const listed = async (uri: string): Promise<Bag[]> =>
      ((await state(uri)).customizations ?? []).filter((one: Bag) => String(one.id).startsWith('connectors://'));
    /** The action tool the session offers, or nothing. */
    const tool = async (uri: string): Promise<Bag | undefined> =>
      ((await state(uri)).serverTools ?? []).find((one: Bag) => one.name === 'mail_send');
    /** Switch one connector, as VS Code sends it: the whole enablement. */
    const toggle = async (uri: string, id: string, enablement: Bag[]) => {
      await client.handle({ method: 'dispatchAction', params: { channel: uri, action: { type: 'session/customizationToggled', id, enablement } } });
      await settle();
    };
    /** Send one turn. */
    const send = async (uri: string, text: string) => {
      const chat = String((await state(uri)).defaultChat);
      await client.handle({
        method: 'dispatchAction',
        params: { channel: chat, action: { type: 'chat/turnStarted', turnId: `t-${String(Math.random())}`, startedAt: new Date().toISOString(), message: { origin: { kind: 'user' }, text } } },
      });
      await settle();
    };
    return { client, start, state, listed, tool, toggle, send };
  };

  return { host, put, remove, as, told, dir };
}

describe('a session lists its connectors', () => {
  it('lists only what its owner may read: their own, their teams\' and the host\'s', async () => {
    const { put, as } = await world();
    await put('mine', 'user:ana', { title: 'Work Mail' });
    await put('theirs', 'user:bo');
    await put('ops', 'team:ops');
    await put('shared', 'host');

    const ana = await as('ana');
    await ana.start('ahp-session:/ana');
    expect((await ana.listed('ahp-session:/ana')).map((one) => one.id)).toEqual(['connectors://mail/mine', 'connectors://mail/shared']);

    const bo = await as('bo');
    await bo.start('ahp-session:/bo');
    expect((await bo.listed('ahp-session:/bo')).map((one) => one.id))
      .toEqual(['connectors://mail/ops', 'connectors://mail/shared', 'connectors://mail/theirs']);

    // A person without connector:list reads no connector, the host's included.
    const cy = await as('cy');
    await cy.start('ahp-session:/cy');
    expect(await cy.listed('ahp-session:/cy')).toEqual([]);
    expect(await cy.tool('ahp-session:/cy')).toBeUndefined();

    // The root connection's session is the host's own, and reads every one.
    const root = await as('root');
    await root.start('ahp-session:/root');
    expect((await root.listed('ahp-session:/root')).map((one) => one.id)).toHaveLength(4);
  });

  it('lists only connectors of an adapter that runs an action', async () => {
    const { put, as } = await world();
    await put('mine', 'user:ana');
    await put('signin', 'user:ana', { adapter: 'login' });
    const ana = await as('ana');
    await ana.start('ahp-session:/ana');
    expect((await ana.listed('ahp-session:/ana')).map((one) => one.id)).toEqual(['connectors://mail/mine']);
  });

  it('lists no connector whose adapter\'s actions say it runs none', async () => {
    const { put, as } = await world();
    await put('mine', 'user:ana');
    await put('mute', 'user:ana', { config: { runs: false } });
    const ana = await as('ana');
    await ana.start('ahp-session:/ana');
    expect((await ana.listed('ahp-session:/ana')).map((one) => one.id)).toEqual(['connectors://mail/mine']);
  });

  it('draws each one as VS Code draws a connector of an account', async () => {
    const { put, as } = await world();
    await put('mine', 'user:ana', { title: 'Work Mail' });
    const ana = await as('ana');
    await ana.start('ahp-session:/ana');
    expect(await ana.listed('ahp-session:/ana')).toEqual([{
      type: 'mcpServer',
      id: 'connectors://mail/mine',
      uri: 'connectors://mail/mine.json',
      // The id, which never changes; a client draws the display name.
      name: 'mine',
      icons: [{ src: 'data:image/png;base64,AA==' }],
      state: { kind: 'ready' },
      // Its tools over the session's channel, sent to every client.
      channel: expect.stringMatching(/^mcp:\/\/connectors\//u),
      mcpApp: { capabilities: { serverTools: { listChanged: true } } },
      _meta: { 'agentHost.mcpServerSource': 'account', 'vscode.mcpServerDisplayName': 'Work Mail', 'ahpd.connectorAlias': 'work-mail' },
    }]);
  });

  it('names the account its check said beside the title', async () => {
    const { put, as } = await world();
    await put('wpb', 'user:ana', { title: 'WPB', config: { account: '+55 67 99999-6777 · Shop' } });
    const ana = await as('ana');
    await ana.start('ahp-session:/ana');
    const [one] = await ana.listed('ahp-session:/ana');
    expect(one?.name).toBe('wpb');
    expect(one?._meta).toMatchObject({
      'vscode.mcpServerDisplayName': 'WPB · +55 67 99999-6777 · Shop',
      'ahpd.connectorAccount': '+55 67 99999-6777 · Shop',
    });
  });

  it('binds every listed connector by default, under its title or its id', async () => {
    const { put, as } = await world();
    await put('mine', 'user:ana', { title: 'Work Mail' });
    await put('shared', 'host');
    const ana = await as('ana');
    await ana.start('ahp-session:/ana');
    const tool = await ana.tool('ahp-session:/ana');
    expect(tool?.inputSchema.properties.connector.enum).toEqual(['work-mail', 'shared']);
  });

  it('leaves a connector off that its record says is off by default', async () => {
    const { put, as } = await world();
    await put('mine', 'user:ana', { sessionDefault: 'off' });
    const ana = await as('ana');
    await ana.start('ahp-session:/ana');
    const [one] = await ana.listed('ahp-session:/ana');
    // The default is said as an entry for every session, which a client reads as off.
    expect(one?.enablement).toEqual([{ kind: 'global', enabled: false }]);
    expect(await ana.tool('ahp-session:/ana')).toBeUndefined();

    // Switched on in this session, its tools are offered.
    await ana.toggle('ahp-session:/ana', 'connectors://mail/mine', [{ kind: 'session', enabled: true }, { kind: 'global', enabled: false }]);
    expect(await ana.tool('ahp-session:/ana')).toBeDefined();
  });

  it('keeps the connectors map a session was started with, as on', async () => {
    const { put, as } = await world();
    await put('mine', 'user:ana', { title: 'Work Mail' });
    await put('shared', 'host', { sessionDefault: 'off' });
    const ana = await as('ana');
    await ana.start('ahp-session:/ana', { connectors: { work: 'connectors://mail/shared' } });
    const listed = await ana.listed('ahp-session:/ana');
    const shared = listed.find((one) => one.id === 'connectors://mail/shared');
    // The start map is a decision about this session, and its alias is the map's.
    expect(shared?.enablement?.[0]).toEqual({ kind: 'session', enabled: true });
    expect(shared?._meta['ahpd.connectorAlias']).toBe('work');
    expect((await ana.tool('ahp-session:/ana'))?.inputSchema.properties.connector.enum).toEqual(['work', 'work-mail']);

    // A switch in this session is the only thing that takes it away.
    await ana.toggle('ahp-session:/ana', 'connectors://mail/shared', [{ kind: 'session', enabled: false }]);
    expect(await ana.tool('ahp-session:/ana')).toMatchObject({ inputSchema: { properties: { to: { type: 'string' } } } });
    expect((await ana.tool('ahp-session:/ana'))?.inputSchema.properties.connector).toBeUndefined();
  });

  it('lists nothing in a bot\'s session, which keeps its own binding', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ahpd-switches-bot-'));
    dirs.push(dir);
    const { host: plugin, contribution } = pluginHost('bot', context(dir));
    const known = new Set<string>();
    plugin.registerBindings((uri) => (known.has(uri) ? { work: 'connectors://mail/mine' } : undefined));
    const { put, as } = await world({}, contribution);
    await put('mine', 'user:ana');
    await put('shared', 'host');
    const ana = await as('ana');
    const uri = await plugin.startSession({ owner: 'user:ana', provider: 'echo', prompt: 'hello' }, (one) => { known.add(one); });
    await settle();
    expect(await ana.listed(uri)).toEqual([]);
    // The bot's binding alone: one connector, so no choice to make.
    expect((await ana.tool(uri))?.inputSchema.properties.connector).toBeUndefined();
  });
});

describe('a switch while the session runs', () => {
  it('takes the tools away when switched off, and gives them back when switched on', async () => {
    const { put, as } = await world();
    await put('mine', 'user:ana');
    const ana = await as('ana');
    await ana.start('ahp-session:/ana');
    await ana.send('ahp-session:/ana', 'hello');
    expect(await ana.tool('ahp-session:/ana')).toBeDefined();

    await ana.toggle('ahp-session:/ana', 'connectors://mail/mine', [{ kind: 'session', enabled: false }]);
    expect(await ana.tool('ahp-session:/ana')).toBeUndefined();
    expect((await ana.listed('ahp-session:/ana'))[0]?.enablement).toEqual([{ kind: 'session', enabled: false }]);

    await ana.toggle('ahp-session:/ana', 'connectors://mail/mine', [{ kind: 'session', enabled: true }]);
    expect(await ana.tool('ahp-session:/ana')).toBeDefined();
  });

  it('switches every session for a global decision, and the sessions in a folder for a folder one', async () => {
    const { put, as, dir } = await world();
    await put('shared', 'host');
    const root = await as('root');
    const folder = mkdtempSync(join(dir, 'repo-'));
    const elsewhere = mkdtempSync(join(dir, 'other-'));
    await root.start('ahp-session:/a', {}, folder);
    await root.start('ahp-session:/b', {}, folder);
    await root.start('ahp-session:/c', {}, elsewhere);
    const workspace = uriOf(folder);

    // Off in the folder: the two sessions there lose the tools, the third keeps them.
    await root.toggle('ahp-session:/a', 'connectors://mail/shared', [{ kind: 'workspace', uri: workspace, enabled: false }]);
    expect(await root.tool('ahp-session:/a')).toBeUndefined();
    expect(await root.tool('ahp-session:/b')).toBeUndefined();
    expect(await root.tool('ahp-session:/c')).toBeDefined();
    expect((await root.listed('ahp-session:/b'))[0]?.enablement).toEqual([{ kind: 'workspace', uri: workspace, enabled: false }]);

    // Off everywhere, and back on in the folder: the folder decision wins there.
    await root.toggle('ahp-session:/c', 'connectors://mail/shared', [{ kind: 'global', enabled: false }]);
    expect(await root.tool('ahp-session:/c')).toBeUndefined();
    await root.toggle('ahp-session:/a', 'connectors://mail/shared', [{ kind: 'workspace', uri: workspace, enabled: true }, { kind: 'global', enabled: false }]);
    expect(await root.tool('ahp-session:/a')).toBeDefined();
    expect(await root.tool('ahp-session:/b')).toBeDefined();
    expect(await root.tool('ahp-session:/c')).toBeUndefined();

    // A session started later in the folder reads the decisions too.
    await root.start('ahp-session:/d', {}, folder);
    expect(await root.tool('ahp-session:/d')).toBeDefined();
  });

  it('keeps a connector that is off by default on everywhere, once a person turns it on everywhere', async () => {
    const { put, as } = await world();
    await put('shared', 'host', { sessionDefault: 'off' });
    const root = await as('root');
    await root.start('ahp-session:/a');
    await root.toggle('ahp-session:/a', 'connectors://mail/shared', [{ kind: 'global', enabled: true }]);
    await root.start('ahp-session:/b');
    expect(await root.tool('ahp-session:/b')).toBeDefined();
    expect((await root.listed('ahp-session:/b'))[0]?.enablement).toEqual([{ kind: 'global', enabled: true }]);
  });

  it('lists a connector added while the session runs, and drops one removed', async () => {
    const { put, remove, as } = await world();
    const ana = await as('ana');
    await ana.start('ahp-session:/ana');
    expect(await ana.listed('ahp-session:/ana')).toEqual([]);
    await put('mine', 'user:ana');
    expect((await ana.listed('ahp-session:/ana')).map((one) => one.id)).toEqual(['connectors://mail/mine']);
    expect(await ana.tool('ahp-session:/ana')).toBeDefined();
    await remove('mine');
    expect(await ana.listed('ahp-session:/ana')).toEqual([]);
    expect(await ana.tool('ahp-session:/ana')).toBeUndefined();
  });

  it('ignores a switch of a connector the session does not list', async () => {
    const { put, as } = await world();
    await put('theirs', 'user:bo');
    const ana = await as('ana');
    await ana.start('ahp-session:/ana');
    await ana.toggle('ahp-session:/ana', 'connectors://mail/theirs', [{ kind: 'session', enabled: true }]);
    expect(await ana.listed('ahp-session:/ana')).toEqual([]);
    expect(await ana.tool('ahp-session:/ana')).toBeUndefined();
  });
});

describe('telling the agent', () => {
  it('tells it nothing by default', async () => {
    const { put, as, told } = await world();
    await put('mine', 'user:ana', { title: 'Work Mail' });
    const ana = await as('ana');
    await ana.start('ahp-session:/ana');
    await ana.send('ahp-session:/ana', 'one');
    await ana.toggle('ahp-session:/ana', 'connectors://mail/mine', [{ kind: 'session', enabled: false }]);
    await ana.send('ahp-session:/ana', 'two');
    expect(told).toHaveLength(2);
    expect(told.flat().filter((one) => one.includes('connector'))).toEqual([]);
  });

  it('tells it once, on the next turn, when connectorSwitchNotes is on', async () => {
    const { put, as, told } = await world({ connectorSwitchNotes: true });
    await put('mine', 'user:ana', { title: 'Work Mail' });
    const ana = await as('ana');
    await ana.start('ahp-session:/ana');
    await ana.send('ahp-session:/ana', 'one');
    await ana.toggle('ahp-session:/ana', 'connectors://mail/mine', [{ kind: 'session', enabled: false }]);
    await ana.send('ahp-session:/ana', 'two');
    await ana.toggle('ahp-session:/ana', 'connectors://mail/mine', [{ kind: 'session', enabled: true }]);
    await ana.send('ahp-session:/ana', 'three');
    await ana.send('ahp-session:/ana', 'four');
    expect(told.map((one) => one.filter((line) => line.includes('connector')))).toEqual([
      [],
      ['The connector "Work Mail" (mail) is now off in this session. Its tools are no longer offered.'],
      ['The connector "Work Mail" (mail) is now on in this session, as work-mail. Its actions are offered as tools.'],
      [],
    ]);
  });
});
