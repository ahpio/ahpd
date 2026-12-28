---
title: A person watches the host's approvals
domain: plugin
status: built
priority: medium
created: 2026-12-28
revalidated: 2026-12-28
requires:
  - plans/host/20261226-1150-one-list-of-what-waits-for-a-person/plan.md
changes:
  - specs/push-notifications.md
refs:
  - "[code://packages/push/src/plugin.ts#L380-L435](../../../../packages/push/src/plugin.ts#L380-L435) - `watcherDevices` and the `approval` notice, which now adds the watchers' devices"
  - "[code://packages/push/src/watch.ts](../../../../packages/push/src/watch.ts) - the switch, its store and `x-ahpd/push/settings`"
  - "[code://packages/push/src/channel.ts](../../../../packages/push/src/channel.ts) - `x-ahpd/push/put`, the pattern the new command follows"
  - "[code://packages/push/src/provider.ts](../../../../packages/push/src/provider.ts) - `deviceStore`, the pattern the switch store follows"
  - "[code://packages/sdk/src/plugins/plugins.ts#L1641-L1660](../../../../packages/sdk/src/plugins/plugins.ts#L1641-L1660) - `ownerGrantsOf`, the host API that answers whether a person holds `*:*` now"
  - "[code://packages/sdk/src/host/owners.ts#L123-L127](../../../../packages/sdk/src/host/owners.ts#L123-L127) - `actingFor`, which answers `root:` and `plugin:` owners as the host"
---

## Goal

A person who holds `*:*` may watch the approvals that the host or a plugin owns.
Today such an item reaches no device, though a holder of `*:*` may see and answer it.
Watching sends its notice to the watcher's devices, and gives no new access.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `rg -n "ownerGrants" packages` - the host already answers what an owner may do, so the plugin needs no new SDK API.
- `rg -n "preferences|userSettings" packages/sdk/src` - no store of a person's push settings exists; a device record is the only push state.

### Runtime path

```
x-ahpd/push/settings { watch } -> *:* check -> push-watch.json
approval waiting, owner root: or plugin: -> each watcher -> ownerGrants(watcher).can('*:*') now -> their person devices
owner devices + watcher devices -> one entry per device -> deliver
```

### Gaps

- Not found: a per-person push setting - searched `settings`, `watch` in `packages/push/src`.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Only a holder of `*:*` may watch; watching adds notices and no access | Softov, 2026-12-28: "Who may watch: holders of `*:*` only" | 01 |
| A person who loses `*:*` stops getting watch notices; the plugin checks at each send, not only at opt-in | Softov, 2026-12-28 | 01 |
| Each person turns watching on with their own switch in their push settings, off by default, not a root list | Softov, 2026-12-28 | 01 |
| The notice is the approval notice of today: it names the tool and never the call's input | Softov, 2026-12-28: "same as the existing approval notice" | 01 |
| A watched item that is answered or withdrawn stops its retries | Softov, 2026-12-28 | 01 |
| Only an item whose owner is `root:` or `plugin:` is watched; a person's item reaches its owner alone | Softov, 2026-12-28 | 01 |
| A device gets one notice per item, also when it is reached as the owner's and as a watcher's | Softov, 2026-12-28: "Don't send a person two notices for one item" | 01 |
| The switch is `x-ahpd/push/settings` `{ watch? }`, answering `{ watch, mayWatch }`; a read and a turn-off need no grant | (defaulted: a person reads and turns off their own setting, as they read their own devices) | 01 |
| The switch is kept in `<configDir>/push-watch.json`, beside the devices | (defaulted: the file pattern of `push-devices.json`) | 01 |
| A watcher hears on their `person` devices only; a `device` device hears its own client's sessions | (defaulted: the rule `ownerDevices` already applies) | 01 |
| The root connection may watch too; its devices already hear the host's own items | (defaulted: the host answers `root:` as holding everything) | 01 |
| A person who gets `*:*` back hears again, since the switch stays on | (defaulted: the check at each send reads the grant as it is now) | 01 |
| On a host with no users the switch is refused, because every device already hears every item | (defaulted: nothing is left to watch there) | 01 |

## Proposed architecture

- **Data flow** - a person sets the switch; the plugin keeps the owners whose switch is on.
- **Event flow** - the `approval` event, as before; the watchers' devices join the owner's devices.
- **State flow** - `push-watch.json`, read at load and written on each change.
- **Layer responsibilities** - push: the switch, the command and the notices · sdk: `ownerGrants`, unchanged.
- **Source-of-truth files** - [`code://packages/push/src/watch.ts`](../../../../packages/push/src/watch.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a watcher hears the host's items](task-01-a-watcher-hears-the-hosts-items.md) | done | - |

## Risks and tradeoffs

- A host built before `ownerGrants` answers nobody - such a host tells no watcher, which is the closed answer.
- Each watched item reads every watcher's grants - the list of watchers is the holders of `*:*` who opted in, which is short.

## Resume state

- **Done so far:** task 01, 2026-12-28. See [implemented.md](implemented.md).
- **Next action:** none.
- **Open questions:**
  1. The approval notice names the tool and not the connector. Should every approval notice name the connector too? - proposed: keep today's words until Softov says.
  2. Should a watched notice say the item is the host's, not the watcher's own? - proposed: keep the same words.
- **Watch out for:** the `*:*` check runs at each send, so never cache it at opt-in.

## Final verification checklist

- [x] `pnpm vitest run packages/push` passes, with the watching cases.
- [x] `pnpm vitest run packages/sdk/test/approvals.test.ts` passes.
- [x] `pnpm typecheck` passes.
