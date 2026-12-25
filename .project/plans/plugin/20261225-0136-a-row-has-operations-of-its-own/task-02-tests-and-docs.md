---
title: Add tests and update docs for row operations
status: done
depends:
  - task-01-sdk-row-operations.md
layer: "sdk and docs"
refs:
  - "[code://packages/sdk/test/list-runtime.test.ts](../../../../packages/sdk/test/list-runtime.test.ts) - pattern for list channel tests"
  - "[code://docs/plugins/PLUGINS.md](../../../../docs/plugins/PLUGINS.md) - `registerKind` documentation"
---

## Objective

Cover row-specific operations end-to-end with SDK tests, document `rowOperations` in `docs/plugins/PLUGINS.md`, and remove the covered brief.

## Files

- `CREATE: packages/sdk/test/list-row-operations.test.ts` - test discovery, different schemas per row, invocation, input validation, explicit subject-scoped grants, `long` processes, live `changed` updates, instance visibility, relay calls, and invalid entry isolation.
- `UPDATE: docs/plugins/PLUGINS.md` - document `rowOperations(row)` and `ServedRow.rowOperations`.
- `DELETE: .project/briefs/a-row-has-operations-of-its-own.md` - covered by this plan.

## Steps

1. Create `packages/sdk/test/list-row-operations.test.ts` covering discovery, authorization, input checks, `long` processes, live updates, instances, relays, and validation failures.
2. Document `rowOperations` in `docs/plugins/PLUGINS.md`.
3. Delete `.project/briefs/a-row-has-operations-of-its-own.md`.

## Validation

- Run `npx vitest run packages/sdk/test/list*.test.ts packages/sdk/test/strippable.test.ts packages/sdk/test/teardown-check.test.ts`.
- Run `tsc -p tsconfig.json --noEmit`, `tsc -p packages/sdk`, `scripts/boundary.mjs`, `lint-prose.mjs`, and `vitepress build docs`.

## Resume

Completed 2026-12-25. Added `packages/sdk/test/list-row-operations.test.ts`, documented `rowOperations` in `docs/plugins/PLUGINS.md`, and deleted the covered brief.
