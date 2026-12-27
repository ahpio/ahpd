---
title: The redirect callback checks the browser, and is always served - implemented
date: 2026-12-26
refs:
  - "[code://packages/sdk/src/connectors/channel.ts](../../../../packages/sdk/src/connectors/channel.ts)"
  - "[code://packages/server/src/commands/authorize.ts](../../../../packages/server/src/commands/authorize.ts)"
---

The callback refuses a browser signed in to this host as another person.
It falls back to the state when the browser has no host session.
The routes port serves it whatever `routes.allow` names.

## What was built

- [`code://packages/sdk/src/connectors/channel.ts`](../../../../packages/sdk/src/connectors/channel.ts) - `browserSession` and its check in `callback`.
- [`code://packages/server/src/commands/authorize.ts`](../../../../packages/server/src/commands/authorize.ts) - `browserSessionOver`.
- [`code://packages/server/src/commands/run.ts`](../../../../packages/server/src/commands/run.ts) - the wiring, and the callback in `allowedRoutes`.

## Verified

- `packages/sdk/test/connectors-redirect-signin.test.ts`, 19 cases, 4 of them new.
- `packages/server/test/browser-session.test.ts`, 2 cases.
- `packages/server/test/plugin-route.test.ts`, 25 cases, 2 of them new.

## Departures from the plan

- None.

## Left for later

- None. A browser session the host keeps itself, such as a cookie, is not built: see [the decision](../../../decisions/the-host-sets-no-cookie-for-a-redirect-sign-in.md).
