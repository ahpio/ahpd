---
title: A grant narrows to rows - implemented
date: 2026-12-25
refs:
  - git://44b9c0a3f
  - "[code://packages/sdk/src/access/users.ts](../../../../packages/sdk/src/access/users.ts)"
  - "[code://packages/sdk/src/access/relay.ts](../../../../packages/sdk/src/access/relay.ts)"
  - "[code://packages/sdk/src/lists/channel.ts](../../../../packages/sdk/src/lists/channel.ts)"
  - "[code://packages/sdk/src/kinds/operations.ts](../../../../packages/sdk/src/kinds/operations.ts)"
  - "[code://packages/sdk/src/lists/processes.ts](../../../../packages/sdk/src/lists/processes.ts)"
  - "[code://packages/sdk/src/host.ts](../../../../packages/sdk/src/host.ts)"
  - "[code://packages/sdk/test/grant-row-patterns.test.ts](../../../../packages/sdk/test/grant-row-patterns.test.ts)"
---

Roles, minted tokens, standing delegations, and plugin grant entries now support row-narrowed grants written as `<subject>:<operation>:<pattern>` on plugin list subjects.
The host evaluates segment-aware `*` patterns against canonical row keys and enforces exact pattern containment on non-escalation checks.
Every list built with `registerList` enforces row-scoped access centrally in the host.

## What was built

- [`code://packages/sdk/src/access/users.ts`](../../../../packages/sdk/src/access/users.ts) - `ParsedGrant`, `parseGrant`, `supportsRowPatterns`, `matchesRowPattern`, `patternContains`, `isUnscopedGrant`, `holds`, `holdsAny`, `canForRow`, `canSomeFor`, `principalOf.canSome`, and `grantProblem` validation in `mintToken`.
- [`code://packages/sdk/src/access/relay.ts`](../../../../packages/sdk/src/access/relay.ts) - `canSome` on `narrowPrincipal` for delegated actors.
- [`code://packages/sdk/src/plugins/plugins.ts`](../../../../packages/sdk/src/plugins/plugins.ts) - `canSome` on plugin principals.
- [`code://packages/sdk/src/plugins/validate.ts`](../../../../packages/sdk/src/plugins/validate.ts) - `isUnscopedGrant` checks on required-grant plugin declarations and `reconcile` in `CHANNEL_OPTIONAL`.
- [`code://packages/sdk/src/lists/channel.ts`](../../../../packages/sdk/src/lists/channel.ts) - row-filtered snapshots, per-subscriber `shown` tracking, `authorize`, `left`, `reconcile`, and row-gated direct reads.
- [`code://packages/sdk/src/kinds/operations.ts`](../../../../packages/sdk/src/kinds/operations.ts) - row-scoped grant evaluation on targeted operations and relays while keeping list-wide operations unscoped.
- [`code://packages/sdk/src/lists/processes.ts`](../../../../packages/sdk/src/lists/processes.ts) - row-scoped process visibility, event filtering, and stop grant enforcement.
- [`code://packages/sdk/src/host.ts`](../../../../packages/sdk/src/host.ts) - calls `served.channel.reconcile()` when `options.users.watch` fires.
- [`code://packages/sdk/test/grant-row-patterns.test.ts`](../../../../packages/sdk/test/grant-row-patterns.test.ts) - unit and end-to-end tests covering parsing, containment, non-escalation, snapshots, live updates, direct reads, operations, delegations, processes, and reconciliation.

## Verified

- `packages/sdk/test/grant-row-patterns.test.ts` (7 tests) passed.
- Existing user, token, delegation, list, teardown, strippable, and census tests passed.
- `tsc -p tsconfig.json --noEmit`, SDK and server builds, boundary checks, `lint-prose.mjs`, `plans.mjs`, and `vitepress build docs` passed.

## Departures from the plan

- None.

## Left for later

- Target-aware creation permissions (such as allowing `create` only for `staging/*` rows) remain future work.
