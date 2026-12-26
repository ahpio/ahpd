---
title: A connector runs only the actions its adapter says it can - implemented
date: 2026-12-26
refs:
  - "[code://packages/sdk/src/connectors/channel.ts](../../../../packages/sdk/src/connectors/channel.ts)"
  - "[code://packages/sdk/src/connectors/actions.ts](../../../../packages/sdk/src/connectors/actions.ts)"
---

An adapter's `actions(connector)` says which actions one connector runs, and the host offers and runs only those.

## What was built

- [`code://packages/sdk/src/connectors/channel.ts`](../../../../packages/sdk/src/connectors/channel.ts) - `supports`, and the refusal in `run`.
- [`code://packages/sdk/src/connectors/actions.ts`](../../../../packages/sdk/src/connectors/actions.ts) - the narrowed tools.

## Verified

- `packages/sdk/test/connector-own-actions.test.ts`, 5 cases.

## Departures from the plan

- none.
