import { WAIT_MS } from '../../../tools/wait.ts';
import { loggerOf } from '@ahpd/sdk';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { parseYaml, stringifyYaml } from '@cofold/yaml';
import { createHost, ROOT } from '../../sdk/src/host.js';
import { foldHostOptions, pluginHost } from '../../sdk/src/plugins/plugins.js';
import { memoryGroups } from '../../sdk/src/groups/memory.js';
import { memoryRecords } from '../../sdk/src/resources/records.js';
import { fileResources } from '../../sdk/src/resources/resources.js';
import { memorySessions } from '../../sdk/src/sessions/sessions.js';
import { sdkVersion } from '../../sdk/src/version.js';
import { holds } from '../../sdk/src/access/users.js';
import { echo } from '../../../examples/echo/agent.js';
import { apply } from '../src/plugin.js';
import type { LoaderContext } from '../../sdk/src/types/plugin.js';
import type { Peer } from '../../sdk/src/types/rpc.js';
import type { Grant, Users } from '../../sdk/src/types/users.js';
import { CONTRACTS } from './manifest.js';
import { clearFolder } from '../../../tools/holders.ts';

/*
 * A bot's `readsGroups` on its entries in the host's group chats.
 *
 * The host shuts a group to a session that speaks for a participant whose
 * `reads` flag is off. A bot's flag is its own setting, which the plugin
 * copies when the bot joins a group and again when an edit changes it.
 */

const loose: string[] = [];
afterEach(() => { for (const dir of loose.splice(0)) clearFolder(dir); });

const RECORD = { resource: 'ahpd://users', resource_name: 'ahpd users', authorization_servers: ['https://example.test'], required: false };
const PEOPLE: Record<string, Grant[]> = { soft: ['bot:*', 'session:read', 'session:write', 'session:create', 'chat:*'] };

const directory = (): Users => ({
  resource: RECORD,
  verify: async (token) => (PEOPLE[token] === undefined ? undefined : { id: token, roles: ['r'], can: (one) => holds(new Set<string>(PEOPLE[token]), one) }),
  principalOf: async (id) => (PEOPLE[id] === undefined ? undefined : { id, roles: ['r'], can: (one) => holds(new Set<string>(PEOPLE[id]), one) }),
  list: async () => [], grantsOfRoles: async () => [], grantsOfPerson: async () => undefined, add: async () => {},
  roles: async () => [], addRole: async () => {}, removeRole: async () => false, teams: async () => [], projects: async () => [],
  addTeam: async () => {}, addProject: async () => {}, removeTeam: async () => false, removeProject: async () => false,
  remove: async () => false, mint: async () => '',
});

const peer = (): Peer => ({ send: () => {}, notify: () => {}, request: async () => ({}), answered: () => {}, close: () => {} });

/** Wait by the clock until `check` holds. */
const until = async (check: () => Promise<boolean>): Promise<void> => {
  const end = Date.now() + WAIT_MS;
  while (!await check()) {
    if (Date.now() > end) throw new Error('still waiting');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

/** A host with users, group chats and the bot plugin, soft signed in. */
async function hosted() {
  const root = mkdtempSync(join(tmpdir(), 'ahpd-bot-groups-'));
  loose.push(root);
  const context: LoaderContext = {
    path: root, paths: [root], version: sdkVersion(), hostName: 'test', configDir: join(root, 'config'), hasUsers: true,
    log: loggerOf(() => {}), say: () => {}, parseYaml, stringifyYaml,
  };
  const sessions = memorySessions();
  const records = memoryRecords();
  const groups = memoryGroups();
  const { host: plugin, contribution } = pluginHost('bot', context, { contracts: CONTRACTS, sessions: () => sessions, records: () => records, grants: [] });
  apply(plugin, { root: join(root, 'bots') });
  const { options } = foldHostOptions({
    path: root,
    agents: [{ ...echo({ path: root, pace: 0 }), provider: 'base', displayName: 'Base' }],
    resources: fileResources(), sessions, records, users: directory(), groups,
  }, [contribution]);
  const host = createHost(options);
  contribution.connects.host = host;
  const client = host.accept(peer());
  await client.handle({ method: 'initialize', params: { clientId: 'soft', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
  await client.handle({ method: 'authenticate', params: { channel: ROOT, resource: RECORD.resource, token: 'soft' } });
  return { client, groups };
}

/** A group of soft's with `participants`. */
const group = async (client: Awaited<ReturnType<typeof hosted>>['client'], channel: string, participants: unknown[]): Promise<void> => {
  await client.handle({ method: 'createSession', params: { channel, provider: 'group', config: { participants } } });
};

/** The entry of `bot:<slug>` in a group, as the store keeps it. */
const entry = async (groups: Awaited<ReturnType<typeof hosted>>['groups'], id: string, slug: string) =>
  (await groups.read(id))?.participants.find((one) => one.id === `bot:${slug}`);

it('copies a bot that reads no group onto its entry when it joins one', async () => {
  const { client, groups } = await hosted();
  await client.handle({ method: 'x-ahpd/bots/put', params: { id: 'ello', record: { name: 'Ello', readsGroups: false }, createOnly: true } });

  await group(client, 'group:/g1', [{ id: 'bot:ello' }]);
  await until(async () => (await entry(groups, 'g1', 'ello'))?.reads === false);

  expect(await entry(groups, 'g1', 'ello')).toEqual({ id: 'bot:ello', reads: false });
});

it('leaves the entry of a bot that reads groups as it is', async () => {
  const { client, groups } = await hosted();
  await client.handle({ method: 'x-ahpd/bots/put', params: { id: 'otto', record: { name: 'Otto' }, createOnly: true } });
  await client.handle({ method: 'x-ahpd/bots/put', params: { id: 'ello', record: { name: 'Ello', readsGroups: false }, createOnly: true } });

  // Ello's copy is the moment both entries were seen.
  await group(client, 'group:/g1', [{ id: 'bot:otto' }, { id: 'bot:ello' }]);
  await until(async () => (await entry(groups, 'g1', 'ello'))?.reads === false);

  expect(await entry(groups, 'g1', 'otto')).toEqual({ id: 'bot:otto' });
});

it('copies an edit of the setting into every group the bot is in', async () => {
  const { client, groups } = await hosted();
  await client.handle({ method: 'x-ahpd/bots/put', params: { id: 'ello', record: { name: 'Ello', readsGroups: false }, createOnly: true } });
  await group(client, 'group:/g1', [{ id: 'bot:ello' }]);
  await group(client, 'group:/g2', [{ id: 'bot:ello' }]);
  await until(async () => (await entry(groups, 'g1', 'ello'))?.reads === false && (await entry(groups, 'g2', 'ello'))?.reads === false);

  await client.handle({ method: 'x-ahpd/bots/put', params: { id: 'ello', record: { readsGroups: true } } });
  await until(async () => (await entry(groups, 'g1', 'ello'))?.reads === true && (await entry(groups, 'g2', 'ello'))?.reads === true);

  await client.handle({ method: 'x-ahpd/bots/put', params: { id: 'ello', record: { readsGroups: false } } });
  await until(async () => (await entry(groups, 'g1', 'ello'))?.reads === false && (await entry(groups, 'g2', 'ello'))?.reads === false);
});
