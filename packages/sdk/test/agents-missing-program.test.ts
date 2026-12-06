import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { agentsChannel } from '../src/agents/channel.js';
import { invokeOperation } from '../src/kinds/operations.js';
import { createHost, refusalReason } from '../src/host.js';
import { fileUsers } from '../src/access/users.js';
import { memoryRecords } from '../src/resources/records.js';
import { servedRecords } from '../src/resources/recordschannel.js';
import { notInstalled } from '../src/machines/agents.js';
import { echo } from '../../../examples/echo/agent.js';
import type { Agent, AgentInstall, AgentInstaller } from '../src/types/agent.js';
import type { AgentView, ServedEngine } from '../src/types/agents.js';
import type { Grant, HostOptions, Users } from '../src/types/index.js';
import { WAIT_MS } from '../../../tools/wait.ts';
import { clearFolder } from '../../../tools/holders.ts';

/*
 * An agent record whose agent names a program this host cannot find.
 *
 * The engine's agent answers `missingProgram` and `installHint` from `program`,
 * which a case moves to stand for a program installed or removed; the row is
 * what the agents channel makes of it. The host is in this process, over a
 * real users file, so the grants are the ones the daemon would check.
 */

const URI = 'x-ahpd-agents://';
const ROOT = 'ahp-root://';

type Bag = Record<string, any>;

const SCHEMA: Record<string, unknown> = { type: 'object', properties: { target: { type: 'string' } } };

/** What the engine's agents say of their program and their install, which a case moves. */
const program: { missing: string | undefined; hint: string | undefined; install: AgentInstaller | undefined } = {
  missing: undefined, hint: undefined, install: undefined,
};

let home: string;
let usersFile: string;
beforeEach(() => {
  program.missing = undefined;
  program.hint = undefined;
  program.install = undefined;
  home = mkdtempSync(join(tmpdir(), 'ahpd-missing-'));
  usersFile = join(home, 'users.json');
  writeFileSync(usersFile, JSON.stringify({
    roles: {
      maker: ['agent:list', 'agent:put', 'agent:remove', 'session:create', 'session:write'],
      admin: ['agent:list', 'agent:put', 'agent:remove', 'agent:host', 'config:change'],
    },
    users: [{ id: 'cy', roles: ['maker'] }, { id: 'ad', roles: ['admin'] }],
  }));
});
afterEach(() => { clearFolder(home); });

/** An engine over the echo backend whose agents answer `program`. */
const engine = (): ServedEngine => ({
  name: 'checker',
  title: 'Checker',
  description: 'Answers what it is told.',
  schema: SCHEMA,
  by: 'test',
  open: (record: AgentView): Agent => {
    const base = { ...echo({ path: home, pace: 0 }) };
    delete base.probe;
    return {
      ...base,
      provider: record.id,
      displayName: record.name,
      missingProgram: () => program.missing,
      installHint: () => program.hint,
      installer: () => (program.missing === undefined ? undefined : program.install),
    };
  },
});

/** A host serving the agents channel over the one engine, re-checking every `recheckMs`. */
async function served(recheckMs = 60_000) {
  const collection = await memoryRecords().collection('agents', { format: 'json' });
  const engines = { checker: engine() };
  const users = fileUsers({ path: usersFile });
  let host: ReturnType<typeof createHost> | undefined;
  let wire: ReturnType<typeof servedRecords>;
  const hostOptions = (agents: Agent[]): HostOptions => ({
    path: home,
    agents,
    channels: wire.channels,
    methods: wire.methods,
    users,
    agentOwners: () => lists.owners(),
  });
  const lists = agentsChannel({
    collection,
    engines: () => engines,
    vault: () => undefined,
    check: () => {},
    refold: async (agents) => {
      if (host === undefined) throw new Error('no host yet');
      const refused = host.replace(hostOptions(agents));
      if (refused !== undefined) throw new Error(refused);
      return new Set(agents.map((one) => one.provider));
    },
    endSessionsOf: async (id) => { await host?.endSessionsOf(id); },
    recheckMs,
  });
  wire = servedRecords('ahpd', [lists.channel], {
    ...lists.methods,
    'x-ahpd/invokeOperation': invokeOperation({ channels: () => ({ [URI]: lists.operations }), check: () => {} }),
  });
  host = createHost(hostOptions([]));
  await lists.openAll();
  return { host, users, lists, close: async () => { await host?.close(); } };
}

/** A client signed in as `id`, whose notifications are kept. */
const as = async (host: ReturnType<typeof createHost>, users: Users, id: string) => {
  const token = await users.mint(id);
  const seen: Bag[] = [];
  const client = host.accept({
    send: () => {}, request: async () => ({}), answered: () => {}, close: () => {},
    notify: (method, params) => { if (method === 'action') seen.push((params as Bag)['action'] as Bag); },
  });
  await client.handle({ method: 'initialize', params: { clientId: id, protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
  await client.handle({ method: 'authenticate', params: { channel: ROOT, resource: users.resource.resource, token } });
  const call = async (method: string, params: Bag) => client.handle({ method, params }).then(
    (result) => ({ result: result as Bag }),
    (error: { code: number; message: string }) => ({ code: error.code, message: error.message }),
  );
  const rows = async (): Promise<Record<string, Bag>> => {
    const answer = await call('subscribe', { channel: URI }) as Bag;
    const records = (answer['result'] as Bag)['snapshot'].state.records as { id: string; record: Bag }[];
    return Object.fromEntries(records.map((one) => [one.id, one.record]));
  };
  /** The operations the channel lists, by id. */
  const operations = async (): Promise<Record<string, Bag>> => {
    const answer = await call('subscribe', { channel: URI }) as Bag;
    const listed = (answer['result'] as Bag)['snapshot'].state.operations as Bag[];
    return Object.fromEntries(listed.map((one) => [one['id'], one]));
  };
  const agents = async (): Promise<string[]> => {
    const answer = await call('subscribe', { channel: ROOT }) as Bag;
    return ((answer['result'] as Bag)['snapshot'].state.agents as { provider: string }[]).map((one) => one.provider);
  };
  return { call, rows, operations, agents, seen };
};

/** Wait by the clock until `check` holds. */
const until = async (check: () => boolean, ms = WAIT_MS): Promise<void> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((done) => { setTimeout(done, 5); });
  }
  throw new Error(`still waiting after ${ms} ms`);
};

const put = { id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a' } };

it('says the sentence with the program and its install line', () => {
  expect(notInstalled('agy', 'curl -fsSL https://antigravity.google/cli/install.sh | bash'))
    .toBe('agy is not installed: curl -fsSL https://antigravity.google/cli/install.sh | bash');
  expect(notInstalled('agy', undefined))
    .toBe('agy is not installed; install it, or put its directory on the PATH the daemon runs with');
});

it('reads a record whose program is missing as unavailable, with the sentence as its alert', async () => {
  program.missing = 'agy';
  program.hint = 'curl -fsSL https://antigravity.google/cli/install.sh | bash';
  const { host, users, close } = await served();
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', put);

  const row = (await cy.rows())['mine'];
  expect(row?.['state']).toBe('unavailable');
  expect(row?.['alerts']).toEqual([expect.objectContaining({
    level: 'error',
    ref: 'program',
    text: 'agy is not installed: curl -fsSL https://antigravity.google/cli/install.sh | bash',
  })]);
  // It stays in the root list, so a session placed in a machine may still pick it.
  expect(await cy.agents()).toContain('mine');
  await close();
});

it('reads it ready on the next read once the program is found', async () => {
  program.missing = 'agy';
  const { host, users, close } = await served();
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', put);
  expect((await cy.rows())['mine']?.['state']).toBe('unavailable');

  program.missing = undefined;
  const row = (await cy.rows())['mine'];
  expect(row?.['state']).toBe('ready');
  expect(row?.['alerts']).toBeUndefined();
  await close();
});

it('sends a reader the ready row once the timer finds the program, with no read of its own', async () => {
  program.missing = 'agy';
  const { host, users, close } = await served(20);
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', put);
  expect((await cy.rows())['mine']?.['state']).toBe('unavailable');

  program.missing = undefined;
  await until(() => cy.seen.some((one) => one['type'] === 'x-ahpd-agents/changed' && one['id'] === 'mine' && one['record']?.['state'] === 'ready'));
  await close();
});

it('gives a record that is off no program alert', async () => {
  program.missing = 'agy';
  const { host, users, close } = await served();
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', put);
  await cy.call('x-ahpd/agents/disable', { id: 'mine' });

  const row = (await cy.rows())['mine'];
  expect(row?.['state']).toBe('disabled');
  expect(row?.['alerts']).toBeUndefined();
  await close();
});

/** An installer whose run is counted, and which finds the program when `works`. */
const installer = (works: boolean, output = 'installed'): { made: AgentInstaller; runs: () => number } => {
  let runs = 0;
  return {
    made: {
      line: 'curl -fsSL https://example.test/install.sh | bash',
      run: async (): Promise<AgentInstall> => {
        runs += 1;
        if (works) program.missing = undefined;
        return { ok: works, exitCode: works ? 0 : 1, output };
      },
    },
    runs: () => runs,
  };
};

/** The host record the admin makes, which the install is run on. */
const hostPut = { ...put, owner: 'host' };

it('lists install with config:change, and says it runs a script from the internet', async () => {
  const { host, users, close } = await served();
  const ad = await as(host, users, 'ad');
  const listed = (await ad.operations())['install'];
  expect(listed).toMatchObject({ grant: 'config:change', scopes: ['agent'] });
  expect(String(listed?.['confirmation'])).toContain('from the internet');
  await close();
});

it('offers install only while the program is missing and the agent ships a line', async () => {
  program.missing = 'agy';
  const { host, users, close } = await served();
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', put);
  // No line shipped: the program is installed by hand.
  expect((await cy.rows())['mine']?.['operations']).not.toContain('install');

  program.install = installer(true).made;
  expect((await cy.rows())['mine']?.['operations']).toContain('install');

  program.missing = undefined;
  expect((await cy.rows())['mine']?.['operations']).not.toContain('install');
  await close();
});

it('refuses the install to a caller without config:change, in the host\'s words, and runs nothing', async () => {
  program.missing = 'agy';
  const made = installer(true);
  program.install = made.made;
  const { host, users, close } = await served();
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', put);

  const invoked = await cy.call('x-ahpd/invokeOperation', { channel: URI, operationId: 'install', target: { id: 'mine' } });
  // The gate's refusal, as for every operation a caller holds no grant for.
  expect(invoked).toEqual({ code: -32009, message: refusalReason('cy', 'operation:invoke' as Grant) });
  expect(await cy.call('x-ahpd/agents/install', { id: 'mine' })).toEqual({ code: -32009, message: refusalReason('cy', 'config:change' as Grant) });
  expect(made.runs()).toBe(0);
  await close();
});

it('runs the install once for config:change, checks the record again and answers its row', async () => {
  program.missing = 'agy';
  const made = installer(true);
  program.install = made.made;
  const { host, users, close } = await served();
  const ad = await as(host, users, 'ad');
  await ad.call('x-ahpd/agents/put', hostPut);
  // Nothing runs by itself: a put, a read and a refresh do not install.
  await ad.rows();
  expect(made.runs()).toBe(0);

  const answer = await ad.call('x-ahpd/invokeOperation', { channel: URI, operationId: 'install', target: { id: 'mine' } }) as Bag;
  expect(made.runs()).toBe(1);
  expect(answer['result']).toMatchObject({ ok: true, exitCode: 0, output: 'installed', line: 'curl -fsSL https://example.test/install.sh | bash' });
  expect(answer['result']['row']).toMatchObject({ id: 'mine', state: 'ready' });
  expect(answer['result']['row']['alerts']).toBeUndefined();
  expect((await ad.rows())['mine']?.['state']).toBe('ready');
  await close();
});

it('keeps a failed install as an alert, and the record unavailable', async () => {
  program.missing = 'agy';
  program.install = installer(false, 'downloading\ncurl: (6) Could not resolve host').made;
  const { host, users, close } = await served();
  const ad = await as(host, users, 'ad');
  await ad.call('x-ahpd/agents/put', hostPut);

  const answer = await ad.call('x-ahpd/agents/install', { id: 'mine' }) as Bag;
  expect(answer['result']).toMatchObject({ ok: false, exitCode: 1 });
  const row = (await ad.rows())['mine'];
  expect(row?.['state']).toBe('unavailable');
  expect(row?.['alerts']).toEqual(expect.arrayContaining([
    expect.objectContaining({ ref: 'install', level: 'error', text: 'The install failed with exit code 1: curl: (6) Could not resolve host' }),
    expect.objectContaining({ ref: 'program' }),
  ]));
  await close();
});

it('refuses a second install of one record while one runs', async () => {
  program.missing = 'agy';
  let release: () => void = () => {};
  const held = new Promise<void>((done) => { release = done; });
  let runs = 0;
  program.install = {
    line: 'curl -fsSL https://example.test/install.sh | bash',
    run: async () => { runs += 1; await held; program.missing = undefined; return { ok: true, exitCode: 0, output: '' }; },
  };
  const { host, users, close } = await served();
  const ad = await as(host, users, 'ad');
  await ad.call('x-ahpd/agents/put', hostPut);

  const first = ad.call('x-ahpd/agents/install', { id: 'mine' });
  await until(() => runs === 1);
  expect(await ad.call('x-ahpd/agents/install', { id: 'mine' })).toMatchObject({ message: 'An install of mine is already running.' });
  // A check is not held behind the install.
  expect(await ad.call('x-ahpd/agents/check', { id: 'mine' })).toMatchObject({ result: { id: 'mine' } });
  release();
  expect(await first).toMatchObject({ result: { ok: true } });
  expect(runs).toBe(1);
  await close();
});
