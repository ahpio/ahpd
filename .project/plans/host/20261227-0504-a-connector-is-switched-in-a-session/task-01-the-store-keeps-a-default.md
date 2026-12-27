---
title: The store keeps a decision against a default
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/plugins/enablement.ts](../../../../packages/sdk/src/plugins/enablement.ts) - `memoryEnablement`, which drops a decision equal to on"
  - "[code://packages/server/src/enablement.ts](../../../../packages/server/src/enablement.ts) - the daemon's store, which seeds itself through the setters"
---

## Objective

`setGlobal` and `setFolder` take the default a key falls back to, so a connector whose default is off can be kept on.
A setter called without one behaves as before.

## Files

- `UPDATE: packages/sdk/src/plugins/enablement.ts` - an optional `base` on both setters, used where the store compares with what a key inherits.
- `UPDATE: packages/server/src/enablement.ts` - pass `base` through, and seed each read decision against its opposite so it is kept.
- `UPDATE: packages/sdk/test/enablement.test.ts` - a global and a folder decision of on, kept against a default of off.

## Steps

1. Add `base?: boolean` to `EnablementStore.setGlobal` and `setFolder`.
2. Compare a decision with `base ?? true` where the store compared it with on.
3. Pass `base` through the file store, and seed a read decision with `!on`.
4. Write the cases.

## Validation

- The enablement tests pass, the old cases unchanged.

## Resume

- Built `base` on both setters of `memoryEnablement` and the daemon's file store. The file store seeds each read decision against its opposite.
- Tests: `packages/sdk/test/enablement.test.ts` and `packages/server/test/enablement.test.ts` pass (13).
