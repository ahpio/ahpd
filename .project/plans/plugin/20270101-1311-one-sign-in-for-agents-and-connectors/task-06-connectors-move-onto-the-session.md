---
title: Connectors move onto the shared session
status: doing
depends: [05]
layer: "sdk"
refs:
  - "[code://packages/sdk/src/connectors/channel.ts](../../../../packages/sdk/src/connectors/channel.ts) - the table, polling and waiting that the session replaces"
---

## Objective

The connectors channel uses the shared session for its device, code and redirect flows, and keeps no copy of the logic.
It starts only after Softov has validated the agents' sign-in.

## Files

- `UPDATE: packages/sdk/src/connectors/channel.ts` - `signin` and `signin-finish` use the session.
- `UPDATE: packages/sdk/src/signin/session.ts` - anything the connectors need that agents did not.

## Steps

1. Read the session and the connectors' table side by side and list each difference.
2. Give the session what the connectors need, with a test for each.
3. Move the device flow, then the pasted-code flow, and run the connector tests after each.
4. Remove the table, the polling and the waiters from the connectors channel.

## Validation

- `npx vitest run packages/sdk` passes with no connector test edited.

## Resume

- **Done so far:** 2027-01-01, branch `feat/connectors-use-sign-in-session`.
  The connectors' table, polling and waiters are gone.
  The session gained `begin(state)`, `peek`, a `busy` flow, a `once` flow and a finish `context`, with a test for each.
  The redirect callback finds its sign-in by `peek` and settles it through the flow's own promise.
  No connector test was edited, and `packages/sdk` and `packages/server` pass.
- **Next action:** Softov tries a connector sign-in by hand, then the pull request merges.
