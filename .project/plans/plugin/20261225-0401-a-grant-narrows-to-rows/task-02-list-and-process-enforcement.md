---
title: Enforce row grants on lists, operations, and processes
status: done
depends:
  - task-01-grant-parsing-and-containment.md
layer: "sdk lists and host"
refs:
  - "[code://packages/sdk/src/lists/channel.ts](../../../../packages/sdk/src/lists/channel.ts) - `listChannel` snapshots, updates, direct reads, and reconciliation"
  - "[code://packages/sdk/src/kinds/operations.ts](../../../../packages/sdk/src/kinds/operations.ts) - `invokeOperation` authorization and relay checks"
  - "[code://packages/sdk/src/lists/processes.ts](../../../../packages/sdk/src/lists/processes.ts) - `processesChannel` visibility and stop grants"
  - "[code://packages/sdk/src/types/plugin.ts](../../../../packages/sdk/src/types/plugin.ts) - optional `reconcile` on `PluginChannel`"
  - "[code://packages/sdk/src/host.ts](../../../../packages/sdk/src/host.ts) - `openUsersWatch` subscription reconciliation"
---

## Objective

Every list created with `registerList` enforces row-narrowed grants across snapshots, live updates, direct reads, operations, relays, and processes.
Existing subscriptions reconcile live when the users directory changes.

## Files

- `UPDATE: packages/sdk/src/types/plugin.ts:365-400` - add optional `reconcile?(): void | Promise<void>` on `PluginChannel`.
- `UPDATE: packages/sdk/src/lists/channel.ts:166-925` - filter rows by `mayReadRow`, add channel and provider `authorize`, track `shown` per client, and add `left` and `reconcile`.
- `UPDATE: packages/sdk/src/kinds/operations.ts:485-580` - scope row-targeted operation grants in `authorize`, `handle`, and `resolveRelay`, while keeping list-wide operations unscoped.
- `UPDATE: packages/sdk/src/lists/processes.ts:45-265` - track process row keys, filter process reads, listings, and events by row grant, and scope stop grants.
- `UPDATE: packages/sdk/src/host.ts:2185-2215` - reconcile served channels that define `reconcile` when `options.users.watch` fires.

## Steps

1. Add optional `reconcile` to `PluginChannel` in `packages/sdk/src/types/plugin.ts` and allow it in `CHANNEL_OPTIONAL` in `plugins/validate.ts`.
2. Update `listChannel` to filter `rowsOf`, `provider.authorize`, `provider.read`, and channel `authorize` using `canForRow` and `canSomeFor`.
3. Track `shown` per client in `listChannel`, clean it in `left(client)`, filter `changed` and `instanceMoved`, and add `reconcile`.
4. Pass `target` as `rowKey` when `listChannel` calls `processes.start` and avoid returning unreadable row records from `run`.
5. Check `canForRow` in `invokeOperation`, pass the scoped grant to `resolveRelay`, and keep list-wide operations unscoped.
6. Update `processesChannel` to filter `all`, `read`, `authorize`, `send`, and `stop` by row-scoped grants when a process targets a row.
7. Invoke `served.channel.reconcile()` inside `openUsersWatch` in `packages/sdk/src/host.ts`.

## Validation

- Run `npm test --workspace=@ahpd/sdk -- test/list-channel.test.ts test/list-instances.test.ts test/list-processes.test.ts test/list-runtime.test.ts test/list-row-operations.test.ts test/list-caller.test.ts test/list-added-operations.test.ts` and confirm all pass.
- Run `npx tsc -p tsconfig.json --noEmit` and confirm zero errors.

## Resume

Completed centralized host enforcement in `listChannel` (snapshots, per-subscriber `shown`, live updates, direct row reads, `authorize`, `left`, `reconcile`), `invokeOperation`, `processesChannel`, and `host.ts` `openUsersWatch` reconciliation.
