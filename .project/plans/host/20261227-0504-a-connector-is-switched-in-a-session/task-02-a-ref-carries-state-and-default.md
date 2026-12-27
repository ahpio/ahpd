---
title: A connector ref carries its state and its default for sessions
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/types/connectors.ts#L206-L217](../../../../packages/sdk/src/types/connectors.ts#L206-L217) - `ConnectorRef`"
  - "[code://packages/sdk/src/connectors/channel.ts](../../../../packages/sdk/src/connectors/channel.ts) - `refOf`, `mayRead` and the put"
---

## Objective

A connector record may hold `sessionDefault: "off"`, set by the put.
Its ref carries that default and the connector's state, and the channel's read rule is one exported function.

## Files

- `UPDATE: packages/sdk/src/types/connectors.ts` - `sessionDefault` on `ConnectorRef`, with `state`.
- `UPDATE: packages/sdk/src/connectors/channel.ts` - `readsConnector(owner, reader)`, used by `mayRead`; `refOf` adds state and default; the put takes `sessionDefault`.
- `UPDATE: packages/sdk/src/index.ts` - export `readsConnector`.
- `UPDATE: packages/sdk/test/connectors-channel.test.ts` - the put keeps `sessionDefault`, refuses a value that is not on or off, and the ref carries it.

## Steps

1. Move the body of `mayRead` into `readsConnector`, which takes the owner.
2. Add `state` and `sessionDefault` to `refOf`.
3. Read `sessionDefault` in `prepare`, refuse anything but `on` or `off`, and write it on the record.
4. Write the cases.

## Validation

- The connectors channel tests pass.

## Resume

- Built `readsConnector`, `state` and `sessionDefault` on `ConnectorRef`, and the put's `sessionDefault`. `ConnectorState` moved to `types/connectors.ts` and is re-exported from the channel.
- Two existing `refs()` expectations now carry `state`.
- Tests: `packages/sdk/test/connectors-channel.test.ts` passes (76).
