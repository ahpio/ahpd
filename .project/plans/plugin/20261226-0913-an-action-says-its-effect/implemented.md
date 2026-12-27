---
title: An action says whether it reads, writes or destroys - implemented
date: 2026-12-26
refs:
  - "[code://packages/sdk/src/connectors/actions.ts](../../../../packages/sdk/src/connectors/actions.ts)"
  - "[code://packages/sdk/src/host/spawn.ts](../../../../packages/sdk/src/host/spawn.ts)"
---

An `action` capability may say `effect`, and its tool's hints, its `effects`, its question and its audit record follow from it.

## What was built

- [`code://packages/sdk/src/connectors/actions.ts`](../../../../packages/sdk/src/connectors/actions.ts) - `hintsOf`.
- [`code://packages/sdk/src/host/permissions.ts`](../../../../packages/sdk/src/host/permissions.ts) - `asksByEffect`.
- [`code://packages/sdk/src/host/spawn.ts`](../../../../packages/sdk/src/host/spawn.ts) - the managed question for a destructive action.

## Verified

- `packages/sdk/test/action-effects.test.ts`, 8 cases.

## Departures from the plan

- none.
