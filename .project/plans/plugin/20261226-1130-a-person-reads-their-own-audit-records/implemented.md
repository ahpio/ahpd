---
title: A person reads their own audit records - implemented
date: 2026-12-26
refs:
  - "[code://packages/sdk/src/audit/audit.ts](../../../../packages/sdk/src/audit/audit.ts)"
  - "[code://packages/sdk/src/access/users.ts](../../../../packages/sdk/src/access/users.ts)"
---

A person reads the audit records of their own acts, their bots and their scheduled calls with `audit:self`, which every built-in role holds.

## What was built

- [`code://packages/sdk/src/audit/audit.ts`](../../../../packages/sdk/src/audit/audit.ts) - the `self` filter and the method.
- [`code://packages/sdk/src/access/users.ts`](../../../../packages/sdk/src/access/users.ts) - the grant and the built-in roles.

## Verified

- `packages/sdk/test/audit.test.ts`, with 4 new cases.
- `packages/sdk/test/users.test.ts`, `users-host.test.ts` and `users-gate-tables.test.ts`.

## Departures from the plan

- None.

## Left for later

- A reader of a shared connector still reads no other person's records on it. See [the first plan's deferred.md](../20261226-0912-the-host-keeps-an-audit-of-action-calls/deferred.md).
