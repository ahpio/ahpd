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
  - specs/host-tools.md
refs:
  - "[code://packages/push/src/plugin.ts#L380-L435](../../../../packages/push/src/plugin.ts#L380-L435) - `watcherDevices` and the `approval` notice, which now adds the watchers' devices"
  - "[code://packages/push/src/watch.ts](../../../../packages/push/src/watch.ts) - the switch, its store and `x-ahpd/push/settings`"
  - "[code://packages/push/src/channel.ts](../../../../packages/push/src/channel.ts) - `x-ahpd/push/put`, the pattern the new command follows"
  - "[code://packages/push/src/provider.ts](../../../../packages/push/src/provider.ts) - `deviceStore`, the pattern the switch store follows"
  - "[code://packages/sdk/src/plugins/plugins.ts#L1641-L1660](../../../../packages/sdk/src/plugins/plugins.ts#L1641-L1660) - `ownerGrantsOf`, the host API that answers whether a person holds `*:*` now"
  - "[code://packages/sdk/src/host/approvals.ts](../../../../packages/sdk/src/host/approvals.ts) - `connectorLabel`, the connector an `approval` event names as a person reads it"
  - "[code://packages/sdk/src/connectors/actions.ts#L104-L117](../../../../packages/sdk/src/connectors/actions.ts#L104-L117) - `bindingLine`, which names a connector by its account as the label does"
  - "https://github.com/ahpio/ahpw/blob/main/src/shell/notify/push.ts - ahpw's push commands, where the watch switch goes"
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
| Every approval notice names the connector as well as the tool: `Approval: <tool> · <connector>` | Softov, 2026-12-28 | 02 |
| The connector is its account label where its check named one, else its title, else its id; never the call's input | Softov, 2026-12-28 | 02 |
| The host adds the label to the `approval` event as `connectorLabel`, from the item's connector | Softov, 2026-12-28: "add it to the `approval` event from the item" | 02 |
| A watcher's body says whose the item is: `Waiting for an answer (host).` or `Waiting for an answer (plugin <name>).` | Softov, 2026-12-28 | 02 |
| A device that owns and watches an item reads the owner's `Waiting for your answer.`, once | Softov, 2026-12-28 | 02 |
| A session's item names an alias, so its event carries no `connectorLabel` | (defaulted: push sends no notice for a session's item) | 02 |
| Every device that gets the notice gets the label, also an owner who may not read the connector | Softov, 2026-12-28 | 02 |
| The label may pass through Expo and the Web Push services in the notice | Softov, 2026-12-28 | 02 |
| The items `x-ahpd/approvals/list` returns carry `connectorLabel` too, to whoever sees the item | Softov, 2026-12-28 | 02 |
| ahpw's approvals list shows the label beside the tool, once ahpw has such a list | Softov, 2026-12-28 | - |
| ahpw shows a watch switch beside its push commands, only where `mayWatch` is true, through `x-ahpd/push/settings` | Softov, 2026-12-28 | 03 |
| ahpw's switch is a palette command, as its push commands are, and shows whether or not the tab pushes | (defaulted: the push settings in ahpw are palette commands, and watching is a person's setting) | 03 |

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
| [02 - a notice names the connector and the owner](task-02-a-notice-names-connector-and-owner.md) | done | 01 |
| [03 - ahpw has the watch switch](task-03-ahpw-has-the-watch-switch.md) | done | 01 |

## Risks and tradeoffs

- A host built before `ownerGrants` answers nobody - such a host tells no watcher, which is the closed answer.
- Each watched item reads every watcher's grants - the list of watchers is the holders of `*:*` who opted in, which is short.

## Resume state

- **Done so far:** tasks 01, 02 and 03, 2026-12-28. See [implemented.md](implemented.md).
- **Next action:** none.
- **Open questions:**
  1. ahpw has no view of `x-ahpd/approvals/list`. Should it get one, with the label beside the tool? - proposed: ask Softov.
- **Watch out for:** the `*:*` check runs at each send, so never cache it at opt-in.

## Final verification checklist

- [x] `pnpm vitest run packages/push` passes, with the watching cases.
- [x] `pnpm vitest run packages/sdk/test/approvals.test.ts` passes.
- [x] `pnpm typecheck` passes.
- [x] `pnpm i18n` passes.
- [x] ahpw's `pnpm typecheck`, `pnpm test` and `pnpm build` pass.
