---
title: An agent row declares its sign-in as a flow
status: done
depends: [01]
layer: "sdk"
refs:
  - "[code://packages/sdk/src/agents/channel.ts](../../../../packages/sdk/src/agents/channel.ts) - `loginOne` and its operations, which the new commands replace"
---

## Objective

An agent declares `signer` with the connectors' flows and the agents channel serves `signin` and `signin-finish` through the shared session.
A settled sign-in marks the agent ready and probes it again.

## Files

- `UPDATE: packages/sdk/src/types/agent.ts` - `Agent.signer` beside `loginer`, with the flow types.
- `UPDATE: packages/sdk/src/agents/channel.ts` - the commands, the operations and `settle`.
- `UPDATE: packages/sdk/test/agents-login.test.ts` - cases for both flows and for a reload.
- `UPDATE: docs/plugins/PLUGINS.md` - the commands and the answer.

## Steps

1. Add `signer` to `Agent` with a settle that carries no values.
2. Serve `signin` and `signin-finish` on the agents channel over the session.
3. Offer the operations while the record may sign in, and the sign-in state while one waits.
4. Keep `login` working until task 05.
5. Test a device flow, a code flow, a repeated start and a second caller.

## Validation

- `npx vitest run packages/sdk` passes.

## Resume

`Agent.signIn` already names the sign-in state hook, so the new hook is `signer`.
The channel answers `{ state, kind, url, code?, expires, resumed, row }` and keeps `login` until task 05, as Softov chose on 2027-01-01.
