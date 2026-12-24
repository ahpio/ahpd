---
title: Add OperationCaller types and forward owner through OperationChannel
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/types/lists.ts](../../../../packages/sdk/src/types/lists.ts) - list kind, operation and process types"
  - "[code://packages/sdk/src/types/index.ts](../../../../packages/sdk/src/types/index.ts) - public SDK type exports"
  - "[code://packages/sdk/src/kinds/operations.ts](../../../../packages/sdk/src/kinds/operations.ts) - `OperationChannel`, `invokeOperation` and `pluginOperationChannels`"
---

## Objective

Define `OperationCaller` on list and process types, export it from `@ahpd/sdk`, and pass `owner` through `invokeOperation` and `OperationChannel.run`.

## Files

- `UPDATE: packages/sdk/src/types/lists.ts:15-315` - add `OperationCaller`, `startedBy` on `ListProcess`, `caller` on `ProcessWork`, and optional `caller` on `invoke`, `start` and `stop`.
- `UPDATE: packages/sdk/src/types/index.ts:75-81` - export `OperationCaller`.
- `UPDATE: packages/sdk/src/kinds/operations.ts:224-465` - add optional `owner` to `OperationChannel.run` and forward it in `invokeOperation` and `pluginOperationChannels`.

## Steps

1. Import `Owner` from `./usage.js` in `packages/sdk/src/types/lists.ts`.
2. Define `OperationCaller` with frozen narrowed fields `owner?`, `id?`, `roles?`, `memberships?` and `can?`.
3. Add optional `caller?: OperationCaller` to `ListKind.invoke`, `ListKind.start`, `ListKind.stop`, `ListOperation.invoke` and `ProcessWork`.
4. Add optional `startedBy?: Owner` to `ListProcess`.
5. Export `OperationCaller` from `packages/sdk/src/types/index.ts`.
6. Add optional `owner?: Owner` as the sixth parameter of `OperationChannel.run` in `packages/sdk/src/kinds/operations.ts`.
7. Accept `owner` in `invokeOperation.handle`, resolve it with `ownerOfPrincipal(reader)` when absent, and forward it to `channel.run`.
8. Forward `owner` in `pluginOperationChannels`.

## Validation

- Run `tsc --noEmit` across the workspace and verify zero type errors.
- Confirm all existing list tests still pass with `node tools/test-run.mjs packages/sdk/test/list*.test.ts`.

## Resume

Done on 2026-12-24. Added `OperationCaller` and `owner` forwarding through `OperationChannel.run`, `invokeOperation` and `pluginOperationChannels`.
