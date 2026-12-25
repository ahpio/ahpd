---
title: Add rowOperations to SDK lists and invokeOperation
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/types/lists.ts#L195-L300](../../../../packages/sdk/src/types/lists.ts#L195-L300) - `ListKind`"
  - "[code://packages/sdk/src/lists/channel.ts#L36-L760](../../../../packages/sdk/src/lists/channel.ts#L36-L760) - `ServedRow` and `listChannel`"
  - "[code://packages/sdk/src/kinds/operations.ts#L221-L595](../../../../packages/sdk/src/kinds/operations.ts#L221-L595) - `OperationChannel` and `invokeOperation`"
  - "[code://packages/sdk/src/plugins/validate.ts#L475-L495](../../../../packages/sdk/src/plugins/validate.ts#L475-L495) - `checkChannel`"
  - "[code://packages/sdk/src/plugins/validate.ts#L1305-L1386](../../../../packages/sdk/src/plugins/validate.ts#L1305-L1386) - `checkListKind`"
---

## Objective

Add `rowOperations?(row)` to `ListKind`, surface validated per-row operations on `ServedRow`, and support target-aware operation resolution in `OperationChannel` and `invokeOperation`.

## Files

- `UPDATE: packages/sdk/src/types/lists.ts:245-305` - add optional `rowOperations?(row)` to `ListKind`.
- `UPDATE: packages/sdk/src/plugins/validate.ts:480-495` - allow optional `operation` on `PluginChannel.operations`.
- `UPDATE: packages/sdk/src/plugins/validate.ts:1350-1386` - validate `rowOperations` is a function when provided on `registerKind`.
- `UPDATE: packages/sdk/src/kinds/operations.ts:221-595` - add optional `operation(operationId, target, reader)` to `OperationChannel`, use it in `authorize` and `handle`, and forward it in `pluginOperationChannels`.
- `UPDATE: packages/sdk/src/lists/channel.ts:36-760` - add `ServedRowOperation`, validate dynamic row operations, attach `rowOperations` to `ServedRow`, implement `operations.operation`, update `offers`, and check `operation.long` in `run`.
- `UPDATE: packages/sdk/src/index.ts:185-195` - export `ServedRowOperation`.

## Steps

1. Add `rowOperations?(row)` to `ListKind` in `packages/sdk/src/types/lists.ts`.
2. Update `checkChannel` and `checkListKind` in `packages/sdk/src/plugins/validate.ts`.
3. Add `operation?(operationId, target, reader)` to `OperationChannel` and wire it through `invokeOperation` and `pluginOperationChannels`.
4. Implement validated `readRowOperations` and `ServedRowOperation` in `packages/sdk/src/lists/channel.ts`.
5. Expose `operations.operation`, update `offers`, and use `operation.long === true` in `packages/sdk/src/lists/channel.ts`.
6. Export `ServedRowOperation` from `packages/sdk/src/index.ts`.

## Validation

- Run `npx vitest run packages/sdk/test/list*.test.ts` and confirm all existing list tests pass.

## Resume

Completed 2026-12-25. Added `ListKind.rowOperations?(row)`, `ServedRowOperation`, validated `readRowOperations` and `operations.operation` in `listChannel`, target-aware operation resolution in `invokeOperation` and `pluginOperationChannels`, and `checkListKind`/`checkChannel` validation.
