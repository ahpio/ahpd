---
title: Unified runtime channel, tests and docs
status: done
depends:
  - task-01-unified-runtime-types-and-validation.md
layer: "sdk, docs"
refs:
  - "[code://packages/sdk/src/lists/channel.ts](../../../../packages/sdk/src/lists/channel.ts) - list channel snapshots, reads, operations and close"
  - "[code://packages/sdk/src/plugins/plugins.ts](../../../../packages/sdk/src/plugins/plugins.ts) - list closer and event wiring in `foldHostOptions`"
  - "[code://packages/sdk/test/list-runtime.test.ts](../../../../packages/sdk/test/list-runtime.test.ts) - runtime kind tests"
  - "[code://packages/sdk/test/list-caller.test.ts](../../../../packages/sdk/test/list-caller.test.ts) - list caller tests"
  - "[code://docs/plugins/PLUGINS.md](../../../../docs/plugins/PLUGINS.md) - plugin list and kind documentation"
---

## Objective

Implement unified `class: 'runtime'` behaviour in `listChannel` and `foldHostOptions`, wire `runtime_state_changed`, update tests for every case, and update `docs/plugins/PLUGINS.md`.

## Files

- `UPDATE: packages/sdk/src/lists/channel.ts` - read live state via `states`/`state`, merge `x-ahpd-live` fields, link `processId`, route `start`/`stop` through `invoke` with `controlGrant`, emit `runtime_state_changed` and honour `stopOnClose`.
- `UPDATE: packages/sdk/src/plugins/plugins.ts` - pass `runtime_state_changed` emitter into `servedList` and register list closers when `stopOnClose === true`.
- `UPDATE: packages/sdk/test/list-runtime.test.ts` - cover live state, batch reads, `processId`, status offers, `controlGrant`, `unreachable`, `changed`, `runtime_state_changed`, `stopOnClose` (`false` and `true`) and validation.
- `UPDATE: packages/sdk/test/list-caller.test.ts` - update runtime fixture to `invoke('start' | 'stop')` and `state`.
- `UPDATE: packages/sdk/test/plugin-lists.test.ts` - test `registerKind` validation for unified `runtime` fields.
- `UPDATE: docs/plugins/PLUGINS.md` - document unified `class: 'runtime'` and `runtime_state_changed`.

## Steps

1. Add `live?: { status: RuntimeStatus }` to `ServedRow` in `packages/sdk/src/lists/channel.ts` and remove the in-memory `runs` map.
2. Read live state via `states` on batch reads and `state` on single reads, degrading thrown errors to `unreachable`.
3. Merge `x-ahpd-live: true` fields onto a fresh copy of `row.record` before `kindOffers`, live-field filtering and sorting.
4. Link `ServedRow.process` via `processUri` when `live.processId` and `kind.processes` exist.
5. Offer `<kind>/start` and `<kind>/stop` under `controlGrant` (default `<list>:put`), hiding both on `unreachable`.
6. Route `<kind>/start` and `<kind>/stop` through `kind.invoke(name, row, undefined, undefined, caller)` returning the refreshed `ServedRow`.
7. Track last observed status per runtime row and emit `runtime_state_changed` through `raise` when status transitions.
8. Stop active rows via `invoke('stop', row)` on host `close` only when `stopOnClose === true`, and wire closers in `foldHostOptions`.
9. Update `list-runtime.test.ts`, `list-caller.test.ts`, `plugin-lists.test.ts` and `docs/plugins/PLUGINS.md`.

## Validation

- Run all SDK list tests, `teardown-check.test.ts`, `strippable.test.ts` and `users-read-census.test.ts`.
- Run `node scripts/boundary.mjs`, `./node_modules/.bin/tsc -p tsconfig.json --noEmit` and `./node_modules/.bin/vitepress build docs`.

## Resume
