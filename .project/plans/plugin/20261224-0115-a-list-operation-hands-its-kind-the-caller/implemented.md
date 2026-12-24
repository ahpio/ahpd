---
title: A list operation hands its kind the caller - implemented
date: 2026-12-24
refs:
  - "[code://packages/sdk/src/types/lists.ts](../../../../packages/sdk/src/types/lists.ts) - `OperationCaller`, `ProcessWork.caller`, `ListProcess.startedBy` and optional `caller` on `invoke`, `start` and `stop`"
  - "[code://packages/sdk/src/kinds/operations.ts](../../../../packages/sdk/src/kinds/operations.ts) - `OperationChannel.run`, `invokeOperation` and `pluginOperationChannels` forwarding `owner`"
  - "[code://packages/sdk/src/lists/channel.ts](../../../../packages/sdk/src/lists/channel.ts) - building `OperationCaller` and passing it to kinds, added operations, runtime hooks and processes"
  - "[code://packages/sdk/src/lists/processes.ts](../../../../packages/sdk/src/lists/processes.ts) - `ProcessWork.caller` and `ServedProcess.startedBy`"
  - "[code://packages/sdk/test/list-caller.test.ts](../../../../packages/sdk/test/list-caller.test.ts) - caller and process attribution cases"
---

A list operation now passes an optional, frozen `OperationCaller` (`{ owner?, id?, roles?, memberships?, can? }`) to `ListKind.invoke`, `ListOperation.invoke`, `ListKind.start` and `ListKind.stop`, carrying no raw `Principal` internals.
Long operations and runtime starts receive the same caller on `ProcessWork.caller`, and `x-ahpd-processes://` exposes `startedBy` on served processes.
Kinds that do not read the extra parameter continue running unchanged.

## What was built

- [`code://packages/sdk/src/types/lists.ts`](../../../../packages/sdk/src/types/lists.ts) - added `OperationCaller`, `ProcessWork.caller`, `ListProcess.startedBy` and optional `caller` parameters on `ListKind.invoke`, `ListKind.start`, `ListKind.stop` and `ListOperation.invoke`.
- [`code://packages/sdk/src/types/index.ts`](../../../../packages/sdk/src/types/index.ts) - exported `OperationCaller` from `@ahpd/sdk`.
- [`code://packages/sdk/src/kinds/operations.ts`](../../../../packages/sdk/src/kinds/operations.ts) - forwarded `owner` from `invokeOperation.handle` through `OperationChannel.run` and `pluginOperationChannels`, deriving it from `reader` when omitted.
- [`code://packages/sdk/src/lists/channel.ts`](../../../../packages/sdk/src/lists/channel.ts) - built `OperationCaller` and passed it to kind operations, added operations, runtime `start`/`stop` and `processes.start`.
- [`code://packages/sdk/src/lists/processes.ts`](../../../../packages/sdk/src/lists/processes.ts) - passed `caller` on `ProcessWork` and surfaced `startedBy` on `ServedProcess`.
- [`code://packages/sdk/test/list-caller.test.ts`](../../../../packages/sdk/test/list-caller.test.ts) - verified user, plugin, root and anonymous callers across short, long, added and runtime operations, plus `createHost` end to end.
- [`code://docs/plugins/PLUGINS.md`](../../../../docs/plugins/PLUGINS.md) - documented `caller` and `startedBy`.

## Verified

- `list-caller.test.ts` (4 tests), `list-channel.test.ts` (8), `list-added-operations.test.ts` (5), `list-processes.test.ts` (6), `list-runtime.test.ts` (5), `lists.test.ts` (3), `plugin-lists.test.ts` (20) and `strippable.test.ts` (2) passed (53/53).
- `list-instances.test.ts`, `list-connector-instances.test.ts`, `list-i18n.test.ts`, `conformance.test.ts`, `wire.test.ts`, `packages/messaging/test/` and `packages/flow/test/` passed (87/87).
- `scripts/boundary.mjs`, workspace `tsc --noEmit` and package builds for `sdk`, `messaging`, `flow` and `server` passed.

## Departures from the plan

- none.

## Left for later

- Relayed person identity (`actsFor`) in `OperationCaller`, covered by [plans/plugin/20261224-0219-a-plugin-relays-the-person-it-acts-for/plan.md](../20261224-0219-a-plugin-relays-the-person-it-acts-for/plan.md).
