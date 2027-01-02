---
title: A sign-in session is a module of its own
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/connectors/channel.ts](../../../../packages/sdk/src/connectors/channel.ts) - the code and device sessions this task moves"
---

## Objective

One session type holds a pending sign-in by state for the caller, polls a device flow, and answers a repeated start with the same state.
The connectors channel is not changed by this task.

## Files

- `CREATE: packages/sdk/src/signin/session.ts` - the session: start, state, expiry, polling, owner rule.
- `CREATE: packages/sdk/test/signin-session.test.ts` - the session alone, with a fake flow.

## Steps

1. Read `signin` and `signin-finish` in the connectors channel and list the states they keep, to copy their rules.
2. Write the session with `start`, `resume`, `finish` and `expire`, and a `settle` each channel gives it.
3. Answer a repeated start by the same caller with the existing state.
4. Refuse any other caller with the host's owner rule.
5. Leave the connectors channel as it is.

## Validation

- `npx vitest run packages/sdk/test/signin-session.test.ts` passes.
- The connectors sign-in tests pass, since nothing there changed.

## Resume

The session has three flows, not two.
`poll` and `code` are the connectors' flows.
`wait` is a promise the flow keeps, for a program that holds its own connection, such as Codex over ACP.
A repeated start answers the same state, and another caller is refused as not theirs, as the connectors refuse.
The connectors channel was not touched by this task; task 06 moved it.
