import { loggerOf } from '../src/log.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createHost } from '../src/host.js';
import { unchecked } from '../src/host/gate.js';
import { foldHostOptions, pluginHost } from '../src/plugins/plugins.js';
import { memorySessions } from '../src/sessions/sessions.js';
import { sdkVersion } from '../src/version.js';
import { echo } from '../../../examples/echo/agent.js';
import { call, hello, peer } from './users-gate-helpers.js';
import type { Bag } from './users-gate-helpers.js';
import type { LoaderContext, PluginPeer } from '../src/types/plugin.js';
import type { Principal } from '../src/types/users.js';

/*
 * A plugin's own connection on a host with no users directory.
 *
 * Such a host trusts every connection, as a one-person host does, except a
 * plugin's own: it may do what its entry's `grants` say and nothing more, at
 * the command gate and at the action gate alike.
 */

const DIR = mkdtempSync(join(tmpdir(), 'ahpd-plugin-grants-no-users-'));

/** The context every plugin in this repository is handed, without a daemon. */
const context = (): LoaderContext => ({
  path: DIR, paths: [DIR], version: sdkVersion(), hostName: 'test', configDir: DIR, log: loggerOf(() => {}), say: () => {},
});

/** A session of the host's own agent, which the plugin did not register. */
const OTHER = 'other:/two';

/** A host with no users, one plugin whose entry grants `session:read`, and a session a person made. */
async function hosting() {
  const { host: plugin, contribution } = pluginHost('reader', context(), { grants: ['session:read'] });
  const { options } = foldHostOptions({
    path: DIR,
    agents: [{ ...echo({ path: DIR, pace: 0 }), provider: 'other', displayName: 'Other' }],
    sessions: memorySessions(),
  }, [contribution]);
  const host = createHost(options);
  for (const one of options.pluginConnects ?? []) one.host = host;
  const person = host.accept(peer());
  await hello(person);
  await call(person, 'createSession', { channel: OTHER, provider: 'other' });
  return { host, plugin, person };
}

/** The plugin's connection, opened, with what the host said on it kept. */
async function connected(plugin: Awaited<ReturnType<typeof hosting>>['plugin']): Promise<{ conn: PluginPeer; heard: Bag[] }> {
  const conn = plugin.connect();
  const heard: Bag[] = [];
  conn.onMessage((message) => { heard.push(message as Bag); });
  await conn.request('initialize', { clientId: 'reader', protocolVersions: ['0.9.0'] });
  return { conn, heard };
}

/** What a request answered, or the message of its refusal. */
const outcome = (asked: Promise<unknown>): Promise<unknown> =>
  asked.then((result) => ({ result }), (error: { message: string }) => ({ refused: error.message }));

/** Wait until `check` holds, for at most two seconds. */
const until = async (check: () => boolean): Promise<void> => {
  const end = Date.now() + 2000;
  while (!check() && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 10));
};

it('lets a plugin do what its grants say on a host with no users', async () => {
  const { plugin } = await hosting();
  const { conn } = await connected(plugin);

  expect(await outcome(conn.request('subscribe', { channel: OTHER }))).toMatchObject({ result: { snapshot: {} } });
});

it('refuses a plugin a command its grants do not hold, on a host with no users', async () => {
  const { plugin } = await hosting();
  const { conn } = await connected(plugin);

  const terminal = await outcome(conn.request('createTerminal', { channel: 'ahp-terminal:/t', session: OTHER }));
  const session = await outcome(conn.request('createSession', { channel: 'other:/three', provider: 'other' }));

  expect(terminal).toMatchObject({ refused: expect.stringContaining('plugin:reader may not terminal:') });
  expect(session).toMatchObject({ refused: expect.stringContaining('plugin:reader may not session:') });
});

it('refuses a plugin an action its grants do not hold, on a host with no users', async () => {
  const { plugin } = await hosting();
  const { conn, heard } = await connected(plugin);
  await conn.request('subscribe', { channel: 'ahp-root://' });

  conn.notify('dispatchAction', { channel: 'ahp-root://', clientSeq: 1, action: { type: 'root/configChanged', config: { workspaceTrust: 'all' } } });
  const rejected = (): string[] => heard
    .filter((one) => one.method === 'action' && typeof one.params?.rejectionReason === 'string')
    .map((one) => String(one.params.rejectionReason));
  await until(() => rejected().length > 0);

  expect(rejected()).toEqual([expect.stringContaining('plugin:reader may not')]);
});

it('still trusts a person and the root on a host with no users', async () => {
  const { person } = await hosting();

  expect(await outcome(call(person, 'createSession', { channel: 'other:/four', provider: 'other' }))).not.toMatchObject({ refused: expect.anything() });
  const plugin: Principal = { id: 'plugin:p', plugin: 'p', roles: [], grants: [], can: () => false };
  expect(unchecked(undefined, {})).toBe(true);
  expect(unchecked(undefined, { root: true, principal: plugin })).toBe(true);
  expect(unchecked(undefined, { principal: plugin })).toBe(false);
  expect(unchecked({}, {})).toBe(false);
});
