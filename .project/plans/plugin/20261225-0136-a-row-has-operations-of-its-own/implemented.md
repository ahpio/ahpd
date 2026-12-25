---
title: A row has operations of its own - implemented
date: 2026-12-25
refs:
  - git://da136b262
  - "[code://packages/sdk/src/types/lists.ts](../../../../packages/sdk/src/types/lists.ts)"
  - "[code://packages/sdk/src/lists/channel.ts](../../../../packages/sdk/src/lists/channel.ts)"
  - "[code://packages/sdk/src/kinds/operations.ts](../../../../packages/sdk/src/kinds/operations.ts)"
  - "[code://packages/sdk/src/plugins/validate.ts](../../../../packages/sdk/src/plugins/validate.ts)"
---

List kinds can now define per-row operations through `rowOperations?(row)` on `registerKind`.
The host validates each row's operations, exposes them on `ServedRow.operations` and `ServedRow.rowOperations`, and runs them through the shared `x-ahpd/invokeOperation` authorization, input validation, and process pipeline.

## What was built

- [`code://packages/sdk/src/types/lists.ts`](../../../../packages/sdk/src/types/lists.ts) - added optional `rowOperations?(row)` on `ListKind`.
- [`code://packages/sdk/src/lists/channel.ts`](../../../../packages/sdk/src/lists/channel.ts) - added `ServedRowOperation`, validated `readRowOperations` (explicit concrete `<list>:<operation>` grants, collision and `long` checks, failure isolation), `ServedRow.rowOperations`, `operations.operation`, updated `offers`, and switched `run` to check `operation.long === true`.
- [`code://packages/sdk/src/lists/processes.ts`](../../../../packages/sdk/src/lists/processes.ts) - recorded each host-started process's operation grant so `x-ahpd/processes/stop` enforces row operation grants.
- [`code://packages/sdk/src/kinds/operations.ts`](../../../../packages/sdk/src/kinds/operations.ts) - added target-aware `OperationChannel.operation?(operationId, target, reader)` used in both `authorize` and `handle`, and forwarded it in `pluginOperationChannels`.
- [`code://packages/sdk/src/plugins/validate.ts`](../../../../packages/sdk/src/plugins/validate.ts) - validated `rowOperations` on `registerKind` and `operations.operation` on `registerChannel`.
- [`code://packages/sdk/src/index.ts`](../../../../packages/sdk/src/index.ts) - exported `ServedRowOperation`.
- [`code://docs/plugins/PLUGINS.md`](../../../../docs/plugins/PLUGINS.md) - documented `rowOperations` and `ServedRow.rowOperations`.

## Verified

- `list-row-operations.test.ts` (7 tests), all other `packages/sdk/test/list*.test.ts` files, `teardown-check.test.ts`, `strippable.test.ts`, and `users-read-census.test.ts`.
- `tsc -p tsconfig.json --noEmit`, `tsc -p packages/sdk`, `node scripts/boundary.mjs`, `lint-prose.mjs`, and `vitepress build docs`.

## Departures from the plan

- None.

## Left for later

- None.
