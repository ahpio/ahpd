---
title: Pass OperationCaller in listChannel and track startedBy in processesChannel
status: done
depends:
  - task-01-caller-types-and-operation-channel.md
layer: "sdk"
refs:
  - "[code://packages/sdk/src/lists/channel.ts](../../../../packages/sdk/src/lists/channel.ts) - `listChannel` operation dispatch"
  - "[code://packages/sdk/src/lists/processes.ts](../../../../packages/sdk/src/lists/processes.ts) - `processesChannel` start and snapshot"
  - "[code://docs/plugins/PLUGINS.md#L910-L985](../../../../docs/plugins/PLUGINS.md#L910-L985) - list and process plugin docs"
---

## Objective

Build `OperationCaller` inside `listChannel`, hand it to kinds, added operations and processes, expose `startedBy` on served processes, and cover every path with tests and docs.

## Files

- `UPDATE: packages/sdk/src/lists/channel.ts:545-595` - build `OperationCaller` and pass it to `added.invoke`, `kind.invoke`, `kind.start`, `kind.stop` and `processes.start`.
- `UPDATE: packages/sdk/src/lists/processes.ts:45-240` - accept optional `caller` in `start`, attach it to `ProcessWork`, and fill `startedBy` on `ServedProcess`.
- `CREATE: packages/sdk/test/list-caller.test.ts` - unit and `createHost` tests for user, plugin, root and anonymous callers across short, long, added and runtime operations.
- `UPDATE: docs/plugins/PLUGINS.md:940-980` - document `OperationCaller` and `startedBy`.

## Steps

1. Accept optional `owner` in `listChannel`'s `operations.run` and construct `OperationCaller` from `reader` and `owner`.
2. Pass `caller` to `added.invoke`, `kind.invoke`, `kind.start` and `kind.stop`.
3. Pass `caller` into `processes.start` for long kind operations, long added operations and runtime `start`.
4. Update `ProcessesServing.start` in `packages/sdk/src/lists/processes.ts` to take optional `caller`, put it on `ProcessWork`, and store `caller.owner`.
5. Populate `startedBy` in `processesChannel`'s `served` helper, preferring `process.startedBy` over the stored owner.
6. Add `packages/sdk/test/list-caller.test.ts` covering user, plugin, root and anonymous callers across short, long, added and runtime operations.
7. Update `docs/plugins/PLUGINS.md` to document `caller` and `startedBy`.

## Validation

- Run `node tools/test-run.mjs packages/sdk/test/list-caller.test.ts` and verify all cases pass.
- Run `pnpm boundary`, `pnpm typecheck`, `pnpm test` and `pnpm build`.

## Resume

Done on 2026-12-24. Wired `OperationCaller` into `listChannel` and `processesChannel`, added `list-caller.test.ts` and updated `PLUGINS.md`.
