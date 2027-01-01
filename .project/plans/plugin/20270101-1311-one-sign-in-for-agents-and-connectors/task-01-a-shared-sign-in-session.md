---
title: A sign-in session is shared by both channels
status: todo
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/connectors/channel.ts](../../../../packages/sdk/src/connectors/channel.ts) - the code and device sessions this task moves"
---

## Objective

One session type holds a pending sign-in by state for the caller, polls a device flow, and answers a repeated start with the same state.
The connectors channel uses it, and its behaviour does not change.

## Files

- `CREATE: packages/sdk/src/signin/session.ts` - the session: start, state, expiry, polling, owner rule.
- `CREATE: packages/sdk/test/signin-session.test.ts` - the session alone, with a fake flow.
- `UPDATE: packages/sdk/src/connectors/channel.ts` - use the session for `signin` and `signin-finish`.

## Steps

1. Read `signin` and `signin-finish` in the connectors channel and list the states they keep.
2. Write the session with `start`, `resume`, `finish` and `expire`, and a `settle` each channel gives it.
3. Answer a repeated start by the same caller with the existing state.
4. Refuse any other caller with the host's owner rule.
5. Move the connectors channel onto the session and run its tests unchanged.

## Validation

- `npx vitest run packages/sdk/test/signin-session.test.ts` passes.
- The connectors sign-in tests pass with no edit.

## Resume

