import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentsChannel } from '../src/agents/channel.js';
import { invokeOperation } from '../src/kinds/operations.js';
import { createHost } from '../src/host.js';
import { RpcError } from '../src/rpc.js';
import { fileUsers } from '../src/access/users.js';
import { memoryRecords } from '../src/resources/records.js';
import { servedRecords } from '../src/resources/recordschannel.js';
import { shellTerminals } from '../src/machines/terminals.js';
import { echo } from '../../../examples/echo/agent.js';
import type { Agent, AgentSigner } from '../src/types/agent.js';
import type { AgentView, ServedEngine } from '../src/types/agents.js';
import type { HostOptions, Users } from '../src/types/index.js';
import { clearFolder } from '../../../tools/holders.ts';

/*
 * An agent record whose agent names a sign-in as a flow, and the person who
 * runs it. The host is in this process, over a real users file, so the grants
 * and the owner rule are the ones the daemon checks.
 */

const URI = 'x-ahpd-agents://';
const ROOT = 'ahp-root://';

type Bag = Record<string, any>;

let home: string;
let usersFile: string;
/** The flow-based sign-in the checker agent offers, when a case sets one. */
let signer: AgentSigner | undefined;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'ahpd-login-'));
  usersFile = join(home, 'users.json');
  writeFileSync(usersFile, JSON.stringify({
    roles: {
      admin: ['agent:list', 'agent:put', 'agent:remove', 'agent:host', 'config:change', 'terminal:*'],
    },
    users: [
      { id: 'ad', roles: ['admin'] },
      { id: 'ed', roles: ['admin'] },
    ],
  }));
  signer = undefined;
});
afterEach(() => { clearFolder(home); });

const SCHEMA: Record<string, unknown> = { type: 'object', properties: { target: { type: 'string' } } };

/** An engine over the echo backend whose agents probe once more each check. */
let probes = 0;
const engine = (): ServedEngine => ({
  name: 'checker',
  title: 'Checker',
  description: 'Answers what it is told.',
  schema: SCHEMA,
  by: 'test',
  open: (record: AgentView): Agent => ({
    ...echo({ path: home, pace: 0 }),
    provider: record.id,
    displayName: record.name,
    probe: async () => { probes += 1; return { models: [], customizations: [], commands: [] }; },
    ...(signer === undefined ? {} : { signer: () => signer }),
  }),
});

/** A host serving the agents channel over the one engine. */
async function served() {
  probes = 0;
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
    terminals: shellTerminals(),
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
    probeAgain: (id) => { host?.probeAgain(id); },
    onProblem: () => {},
  });
  wire = servedRecords('ahpd', [lists.channel], {
    ...lists.methods,
    'x-ahpd/invokeOperation': invokeOperation({ channels: () => ({ [URI]: lists.operations }), check: () => {}, onProblem: () => {} }),
  });
  host = createHost(hostOptions([]));
  await lists.openAll();
  return {
    host, users, lists,
    close: async () => {
      await host?.close();
      vi.restoreAllMocks();
    },
  };
}

/** A client signed in as `id`. */
const as = async (host: ReturnType<typeof createHost>, users: Users, id: string) => {
  const token = await users.mint(id);
  const client = host.accept({
    send: () => {}, request: async () => ({}), answered: () => {}, close: () => {},
    notify: () => {},
  });
  await client.handle({ method: 'initialize', params: { clientId: id, protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
  await client.handle({ method: 'authenticate', params: { channel: ROOT, resource: users.resource.resource, token } });
  const call = async (method: string, params: Bag) => client.handle({ method, params }).then(
    (result) => ({ result: result as Bag }),
    (error: { code: number; message: string }) => ({ code: error.code, message: error.message }),
  );
  return { call };
};

const put = { id: 'mine', engine: 'checker', owner: 'host', name: 'Mine', config: { target: 'a' } };

describe('an agent signs in as a flow', () => {
  const SHOWN = { url: 'https://auth.example.test/device', code: 'WXYZ-5678', expires: 600 };

  /** A flow the case settles: `done` resolves it, `fail` refuses it. */
  const flowing = (): { done: () => void; fail: (why: string) => void } => {
    let done!: () => void;
    let fail!: (why: string) => void;
    const waits = new Promise<void>((resolve, reject) => { done = resolve; fail = (why) => { reject(new RpcError(-32602, why)); }; });
    waits.catch(() => {});
    signer = { begin: () => Promise.resolve({ kind: 'wait', shown: SHOWN, done: waits }) };
    return { done, fail };
  };

  it('offers signin, answers the page and the code, and answers them again to a repeated start', async () => {
    const { host, users, close } = await served();
    const ad = await as(host, users, 'ad');
    flowing();
    await ad.call('x-ahpd/agents/put', put);
    const first = await ad.call('x-ahpd/agents/signin', { id: 'mine' }) as Bag;
    expect(first['result']).toMatchObject({ kind: 'wait', url: SHOWN.url, code: SHOWN.code, resumed: false });
    expect(first['result']['row']['operations']).toContain('signin');
    expect(first['result']['row']).toMatchObject({ operation: { id: 'signin', status: 'running' } });
    const again = await ad.call('x-ahpd/agents/signin', { id: 'mine' }) as Bag;
    expect(again['result']).toMatchObject({ state: first['result']['state'], code: SHOWN.code, resumed: true });
    await close();
  });

  it('finishes when the flow settles, drops the login alert, and checks the agent again', async () => {
    const { host, users, close } = await served();
    const ad = await as(host, users, 'ad');
    const flow = flowing();
    await ad.call('x-ahpd/agents/put', put);
    const started = await ad.call('x-ahpd/agents/signin', { id: 'mine' }) as Bag;
    const before = probes;
    const finished = ad.call('x-ahpd/agents/signin-finish', { id: 'mine', state: started['result']['state'] });
    flow.done();
    const answer = await finished as Bag;
    expect(answer['result']).toMatchObject({ signedIn: true });
    expect(answer['result']['row']).not.toHaveProperty('operation');
    expect(probes).toBeGreaterThan(before);
    await close();
  });

  it('raises the login alert with the flow\'s refusal, and answers it', async () => {
    const { host, users, close } = await served();
    const ad = await as(host, users, 'ad');
    const flow = flowing();
    await ad.call('x-ahpd/agents/put', put);
    const started = await ad.call('x-ahpd/agents/signin', { id: 'mine' }) as Bag;
    const finished = ad.call('x-ahpd/agents/signin-finish', { id: 'mine', state: started['result']['state'] });
    flow.fail('The page was refused');
    expect(await finished).toMatchObject({ code: -32602 });
    const row = (await ad.call('x-ahpd/agents/signin', { id: 'mine' }) as Bag)['result']['row'];
    expect(row['alerts']).toEqual(expect.arrayContaining([expect.objectContaining({ ref: 'login', level: 'error', text: expect.stringContaining('The page was refused') })]));
    await close();
  });

  it('resumes only the caller\'s own waiting sign-in, and never starts one', async () => {
    const { host, users, close } = await served();
    const ad = await as(host, users, 'ad');
    const ed = await as(host, users, 'ed');
    flowing();
    await ad.call('x-ahpd/agents/put', put);
    expect(await ad.call('x-ahpd/agents/signin', { id: 'mine', resume: true })).toMatchObject({ code: -32602 });
    const first = await ad.call('x-ahpd/agents/signin', { id: 'mine' }) as Bag;
    const back = await ad.call('x-ahpd/agents/signin', { id: 'mine', resume: true }) as Bag;
    expect(back['result']).toMatchObject({ state: first['result']['state'], code: SHOWN.code });
    expect(await ed.call('x-ahpd/agents/signin', { id: 'mine', resume: true })).toMatchObject({ code: -32602 });
    await close();
  });

  it('keeps a sign-in for who started it: another person starts their own and cannot finish it', async () => {
    const { host, users, close } = await served();
    const ad = await as(host, users, 'ad');
    const ed = await as(host, users, 'ed');
    flowing();
    await ad.call('x-ahpd/agents/put', put);
    const mine = await ad.call('x-ahpd/agents/signin', { id: 'mine' }) as Bag;
    const theirs = await ed.call('x-ahpd/agents/signin', { id: 'mine' }) as Bag;
    expect(theirs['result']['state']).not.toBe(mine['result']['state']);
    expect(await ed.call('x-ahpd/agents/signin-finish', { id: 'mine', state: mine['result']['state'] })).toMatchObject({ code: -32602 });
    await close();
  });

  it('is refused for an agent that offers no flow', async () => {
    const { host, users, close } = await served();
    const ad = await as(host, users, 'ad');
    await ad.call('x-ahpd/agents/put', put);
    expect(await ad.call('x-ahpd/agents/signin', { id: 'mine' })).toMatchObject({ code: -32602 });
    await close();
  });
});
