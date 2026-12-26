---
title: A connector action with no session can be refused where a session would ask - implemented
date: 2026-12-26
refs:
  - "[code://packages/sdk/src/host/tooling.ts](../../../../packages/sdk/src/host/tooling.ts)"
---

`sessionlessActionAsks` says what a connector action called with no session does where a session would ask every time. The default, `run`, keeps today's behaviour.

## What was built

- [`code://packages/sdk/src/host/tooling.ts`](../../../../packages/sdk/src/host/tooling.ts) - `refusingWhereItAsks`.
- [`code://packages/server/src/commands/options.ts`](../../../../packages/server/src/commands/options.ts) - the `sessionlessActionAsks` key.

## Verified

- `packages/sdk/test/action-effects.test.ts`, 3 cases for this plan.

## Departures from the plan

- none.

## Left for later

- `ask-owner`, and the choice of the default. See *Resume state* in [plan.md](plan.md).
