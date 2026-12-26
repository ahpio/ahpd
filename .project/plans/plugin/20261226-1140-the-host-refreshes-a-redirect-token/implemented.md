---
title: The host refreshes a redirect sign-in's token - implemented
date: 2026-12-26
refs:
  - "[code://packages/sdk/src/connectors/channel.ts](../../../../packages/sdk/src/connectors/channel.ts)"
  - "[code://packages/sdk/src/connectors/oauth.ts](../../../../packages/sdk/src/connectors/oauth.ts)"
---

The host refreshes a token a redirect sign-in made before it expires, and raises the connector's `refresh` alert when it cannot.

## What was built

- [`code://packages/sdk/src/connectors/oauth.ts`](../../../../packages/sdk/src/connectors/oauth.ts) - the token answer with its lifetime.
- [`code://packages/sdk/src/connectors/channel.ts`](../../../../packages/sdk/src/connectors/channel.ts) - `signedIn`, `keepSecrets` and the refresh timers.

## Verified

- `packages/sdk/test/connectors-redirect-signin.test.ts`, 25 cases, 6 of them for the refresh.

## Departures from the plan

- None.

## Left for later

- Nothing.
