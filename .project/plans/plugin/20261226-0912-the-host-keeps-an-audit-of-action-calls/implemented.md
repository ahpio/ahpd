---
title: The host keeps an audit record of each connector action call - implemented
date: 2026-12-26
refs:
  - "[code://packages/sdk/src/audit/audit.ts](../../../../packages/sdk/src/audit/audit.ts)"
  - "[code://packages/sdk/src/connectors/channel.ts](../../../../packages/sdk/src/connectors/channel.ts)"
---

The host keeps one record of each connector action call in an `audit` store, and `x-ahpd/audit/list` reads them under `audit:all`.

## What was built

- [`code://packages/sdk/src/types/audit.ts`](../../../../packages/sdk/src/types/audit.ts) - the record, the filter and the port.
- [`code://packages/sdk/src/audit/audit.ts`](../../../../packages/sdk/src/audit/audit.ts) - `fileAudit`, `auditMethods` and `actionAuditRecord`.
- [`code://packages/sdk/src/connectors/channel.ts`](../../../../packages/sdk/src/connectors/channel.ts) - one record per call, with `call.target`.
- [`code://packages/sdk/src/connectors/actions.ts`](../../../../packages/sdk/src/connectors/actions.ts) - the caller of each path.
- [`code://packages/server/src/commands/run.ts`](../../../../packages/server/src/commands/run.ts) - the daemon's store, `auditKeepMonths` and the list command.

## Verified

- `packages/sdk/test/audit.test.ts`, 17 cases.
- The grant table tests, the config key tests and the action tool tests.

## Departures from the plan

- A flow's call is `via: 'plugin'` with `plugin: '@ahpd/flow'`, not `via: 'flow'` as the brief wrote, because `toolsFor` does not know which plugin kind asked.
- A bot's session calls are `via: 'session'`. The brief's `bot` value is kept in the type for a later path.

## Left for later

- See [deferred.md](deferred.md).
