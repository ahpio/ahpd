import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { agentsChannel } from '../src/agents/channel.js';
import { invokeOperation } from '../src/kinds/operations.js';
import { createHost } from '../src/host.js';
import { fileUsers } from '../src/access/users.js';
import { memoryRecords } from '../src/resources/records.js';
import { servedRecords } from '../src/resources/recordschannel.js';
import { notInstalled } from '../src/machines/agents.js';
import { echo } from '../../../examples/echo/agent.js';
import type { Agent } from '../src/types/agent.js';
import type { AgentView, ServedEngine } from '../src/types/agents.js';
import type { HostOptions, Users } from '../src/types/index.js';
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

/** What the engine's agents say of their program, which a case moves. */
const program: { missing: string | undefined; hint: string | undefined } = { missing: undefined, hint: undefined };

let home: string;
let usersFile: string;
beforeEach(() => {
  program.missing = undefined;
  program.hint = undefined;
  home = mkdtempSync(join(tmpdir(), 'ahpd-missing-'));
  usersFile = join(home, 'users.json');
  writeFileSync(usersFile, JSON.stringify({
    roles: {
      maker: ['agent:list', 'agent:put', 'agent:remove', 'session:create', 'session:write'],
    },
    users: [{ id: 'cy', roles: ['maker'] }],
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
  const agents = async (): Promise<string[]> => {
    const answer = await call('subscribe', { channel: ROOT }) as Bag;
    return ((answer['result'] as Bag)['snapshot'].state.agents as { provider: string }[]).map((one) => one.provider);
  };
  return { call, rows, agents, seen };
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
