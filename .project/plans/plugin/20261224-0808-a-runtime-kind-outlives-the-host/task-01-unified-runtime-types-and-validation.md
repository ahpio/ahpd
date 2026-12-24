---
title: Unified runtime types and validation
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/types/lists.ts](../../../../packages/sdk/src/types/lists.ts) - list kind contract types"
  - "[code://packages/sdk/src/types/events.ts](../../../../packages/sdk/src/types/events.ts) - host event union"
  - "[code://packages/sdk/src/types/index.ts](../../../../packages/sdk/src/types/index.ts) - SDK type exports"
  - "[code://packages/sdk/src/plugins/validate.ts](../../../../packages/sdk/src/plugins/validate.ts) - `checkListKind` validation"
---

## Objective

Define `RuntimeStatus`, `RuntimeState`, `RuntimeStateChangedEvent` and unified `class: 'runtime'` fields on `ListKind`, export them from `@ahpd/sdk`, and validate them in `checkListKind`.

## Files

- `UPDATE: packages/sdk/src/types/lists.ts` - add `RuntimeStatus` and `RuntimeState`, replace separate `start`/`stop` with `state`, `states`, `controlGrant` and `stopOnClose`.
- `UPDATE: packages/sdk/src/types/events.ts` - add `runtime_state_changed` to `EventName`, `RuntimeStateChangedEvent` and `HostEvent`.
- `UPDATE: packages/sdk/src/types/index.ts` - export `RuntimeState`, `RuntimeStatus` and `RuntimeStateChangedEvent`.
- `UPDATE: packages/sdk/src/plugins/validate.ts` - require `state` on `runtime` kinds, validate `states`, `controlGrant` and `stopOnClose`, keep `processes` optional.

## Steps

1. Add `RuntimeStatus` and `RuntimeState` with optional `processId` and `fields` to `packages/sdk/src/types/lists.ts`.
2. Replace `start` and `stop` on `ListKind` with `state`, `states`, `controlGrant` and `stopOnClose`, documenting `invoke('start' | 'stop')`.
3. Add `RuntimeStateChangedEvent` and `'runtime_state_changed'` to `packages/sdk/src/types/events.ts`.
4. Export `RuntimeState`, `RuntimeStatus` and `RuntimeStateChangedEvent` from `packages/sdk/src/types/index.ts`.
5. Update `checkListKind` in `packages/sdk/src/plugins/validate.ts` to validate runtime fields and reject them on non-runtime kinds.

## Validation

- Run `./node_modules/.bin/tsc -p packages/sdk` and confirm zero errors.
- Verify `checkListKind` rejects missing or invalid runtime fields and runtime fields on `data` kinds.

## Resume
