import { join } from 'node:path';
import { RpcError, readJsonObject, writeJsonAtomic } from '@ahpd/sdk';
import type { Owner, OwnerGrants, PluginMethod } from '@ahpd/sdk';

/**
 * Watching: a person's own switch that adds the host's and the plugins' items
 * on the list of approvals to the notices their devices hear.
 *
 * An item whose owner is a person already reaches that person. One whose owner
 * is the host (`root:<host>`) or a plugin (`plugin:<name>`) reaches no one,
 * and a holder of `*:*` may already see and answer it. Watching adds a notice
 * and no access: only a holder of `*:*` may turn it on, and the grant is read
 * again at each send, so a person who loses it stops hearing (Softov
 * 2026-12-28).
 *
 * The switch is per person, off by default, and kept in `push-watch.json`
 * under the daemon's configuration folder, beside the devices.
 */

/** The command that reads the caller's switch, and sets it when `watch` is given. */
export const SETTINGS = 'x-ahpd/push/settings';

/** The people who turned watching on. */
export interface WatchStore {
  /** Every owner whose switch is on. */
  owners(): Owner[];
  /** Whether one owner's switch is on. */
  has(owner: Owner): boolean;
  /** Turn one owner's switch on or off. */
  set(owner: Owner, watch: boolean): void;
}

/**
 * The switches under one configuration folder, read once and written through.
 *
 * The file is `{ "<owner>": { "watch": true } }`; an owner whose switch is off
 * has no entry. An entry that is not that is left out with one line to `onProblem`.
 */
export const watchStore = (configDir: string, onProblem: (line: string) => void): WatchStore => {
  const file = join(configDir, 'push-watch.json');
  const on = new Set<Owner>();
  const read = readJsonObject(file);
  if (read.ok) {
    for (const [owner, said] of Object.entries(read.value)) {
      const kept = typeof said === 'object' && said !== null && (said as Record<string, unknown>)['watch'] === true;
      if (kept && mayHaveSwitch(owner)) on.add(owner as Owner);
      else onProblem(`${file}: ${owner} is not a person's switch; it was left out`);
    }
  }
  else if (read.kind !== 'missing') {
    onProblem(`${file} could not be read (${read.kind}); nobody watches`);
  }
  const written = (): void => { writeJsonAtomic(file, Object.fromEntries([...on].map((owner) => [owner, { watch: true }]))); };
  return {
    owners: () => [...on],
    has: (owner) => on.has(owner),
    set: (owner, watch) => {
      if (watch === on.has(owner)) return;
      if (watch) on.add(owner);
      else on.delete(owner);
      written();
    },
  };
};

/** Whether an owner may hold a switch: a person, or the root connection, whose devices hear its own items. */
const mayHaveSwitch = (owner: string): boolean => owner.startsWith('user:') || owner.startsWith('root:');

/** Whether an item's owner is one a watcher hears about: the host or a plugin. */
export const watched = (owner: Owner | undefined): boolean =>
  owner !== undefined && (owner.startsWith('root:') || owner.startsWith('plugin:'));

/** What the host answers an owner may do, as `ownerGrants` says it. */
type GrantsOf = (owner: Owner) => Promise<OwnerGrants | 'host' | undefined>;

/**
 * Whether an owner holds `*:*` now, as the host answers it. A host that cannot
 * say answers nothing, which is a no: watching is never given on a guess.
 */
export const holdsAll = async (grantsOf: GrantsOf, owner: Owner): Promise<boolean> => {
  if (!mayHaveSwitch(owner)) return false;
  const grants = await grantsOf(owner);
  return grants === 'host' || (grants !== undefined && grants.can('*:*'));
};

/**
 * `x-ahpd/push/settings` `{ watch? }`: the caller's own push settings.
 *
 * It answers `{ watch, mayWatch }`: whether the caller's switch is on, and
 * whether they hold `*:*` now. `watch: true` turns it on, refused without
 * `*:*`, and `watch: false` turns it off. A read and a turn-off need no grant,
 * as a person reads their own devices; a turn-on needs `push:put`, which `*:*`
 * holds.
 *
 * On a host with no users every device already hears every item, so there is
 * nothing to watch: the answer is `{ watch: false, mayWatch: false }` and a
 * set is refused.
 */
export const settingsMethod = (store: WatchStore, hasUsers: boolean, grantsOf: GrantsOf): PluginMethod => ({
  grant: 'push:put',
  authorize: async (params) => params['watch'] !== true,
  describe: () => ({ title: 'Push settings', description: 'Reads or sets your push settings, such as watching the host\'s approvals.' }),
  handle: async (params, _reader, _client, owner) => {
    const watch = params['watch'];
    if (watch !== undefined && typeof watch !== 'boolean') throw new RpcError(-32602, `${SETTINGS} takes watch as true or false`);
    if (!hasUsers) {
      if (watch !== undefined) throw new RpcError(-32602, 'On a host with no users every device hears every approval already, so there is nothing to watch');
      return { watch: false, mayWatch: false };
    }
    if (owner === undefined || !mayHaveSwitch(owner)) {
      if (watch === true) throw new RpcError(-32009, 'Permission denied: only a person may watch the host\'s approvals');
      return { watch: false, mayWatch: false };
    }
    const mayWatch = await holdsAll(grantsOf, owner);
    if (watch === true && !mayWatch) throw new RpcError(-32009, 'Permission denied: watching the host\'s approvals needs *:*');
    if (watch !== undefined) store.set(owner, watch);
    return { watch: store.has(owner), mayWatch };
  },
});
