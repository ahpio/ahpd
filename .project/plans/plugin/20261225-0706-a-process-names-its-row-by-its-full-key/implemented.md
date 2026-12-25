---
title: A process names its row by its full key - implemented
date: 2026-12-25
refs:
  - git://71985c0b1
  - "[code://packages/sdk/src/lists/processes.ts](../../../../packages/sdk/src/lists/processes.ts)"
  - "[code://packages/sdk/src/types/lists.ts](../../../../packages/sdk/src/types/lists.ts)"
  - "[code://packages/sdk/test/grant-row-patterns.test.ts](../../../../packages/sdk/test/grant-row-patterns.test.ts)"
---

External processes now validate `ListProcess.origin.row` against the list's canonical row key shape before row-narrowed grants apply.
A malformed value reports one plugin warning and fails closed to unnarrowed `<list>:get` and stop grants.

## What was built

- [`code://packages/sdk/src/lists/processes.ts`](../../../../packages/sdk/src/lists/processes.ts) - `originRowProblem`, deduplicated `warnedOrigin` reporting, and fail-closed validation in `rowKeyOf`.
- [`code://packages/sdk/src/types/lists.ts`](../../../../packages/sdk/src/types/lists.ts) - documented `<instance>/<id>` versus `<id>` canonical form on `ListProcess.origin.row`.
- [`code://packages/sdk/test/grant-row-patterns.test.ts`](../../../../packages/sdk/test/grant-row-patterns.test.ts) - verified valid keys, bare ids on instance lists, slashes on plain lists, traversal segments, and warning deduplication.

## Verified

- `packages/sdk/test/grant-row-patterns.test.ts` (9 tests) and `packages/sdk/test/list-processes.test.ts` (6 tests) passed.
- `tsc -p tsconfig.json --noEmit`, `tsc -p packages/sdk`, `lint-prose.mjs`, `plans.mjs`, and `vitepress build docs` passed.

## Departures from the plan

- None.

## Left for later

- None.
