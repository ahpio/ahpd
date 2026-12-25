---
title: Validate ListProcess.origin.row against canonical row key shape
status: done
depends: []
layer: "sdk lists"
refs:
  - "[code://packages/sdk/src/lists/processes.ts](../../../../packages/sdk/src/lists/processes.ts) - `rowKeyOf`, `mayReadProcess`, and `stopRequirement`"
  - "[code://packages/sdk/src/types/lists.ts](../../../../packages/sdk/src/types/lists.ts) - `ListProcess.origin`"
  - "[code://docs/plugins/PLUGINS.md](../../../../docs/plugins/PLUGINS.md) - process documentation"
  - "[code://.project/specs/people-roles-and-grants.md](../../../../.project/specs/people-roles-and-grants.md) - grant specification"
---

## Objective

`processesChannel` validates `ListProcess.origin.row` against `<instance>/<id>` on instance lists and `<id>` on plain lists, failing closed with a plugin warning when malformed.

## Files

- `UPDATE: packages/sdk/src/lists/processes.ts:95-295` - add `originRowProblem`, deduplicated warning reporting, and validated `rowKeyOf`.
- `UPDATE: packages/sdk/src/types/lists.ts:325-335` - document canonical full row key form for `ListProcess.origin.row`.
- `UPDATE: packages/sdk/test/grant-row-patterns.test.ts` - test valid and malformed `origin.row` on instance and plain lists.
- `UPDATE: docs/plugins/PLUGINS.md` - document `origin.row` canonical key rule and fail-closed fallback.
- `UPDATE: .project/specs/people-roles-and-grants.md` - record `origin.row` validation rule.
- `DELETE: .project/briefs/a-process-names-its-row-by-its-full-key.md` - brief covered by this plan.

## Steps

1. Add `originRowProblem` and `warnedOrigin` in `packages/sdk/src/lists/processes.ts`.
2. Validate `process.origin.row` inside `rowKeyOf`, failing closed to `undefined` and reporting one warning when invalid.
3. Update `ListProcess.origin` doc comment in `packages/sdk/src/types/lists.ts`.
4. Add unit and end-to-end tests in `packages/sdk/test/grant-row-patterns.test.ts` for valid and malformed `origin.row` on instance and plain lists.
5. Update `docs/plugins/PLUGINS.md`, `.project/specs/people-roles-and-grants.md`, and close the plan.

## Validation

- Run `npx vitest run packages/sdk/test/grant-row-patterns.test.ts packages/sdk/test/list-processes.test.ts` and confirm all tests pass.
- Run `npx tsc -p tsconfig.json --noEmit` and confirm zero errors.
- Run `node .agents/skills/do-spec/scripts/lint-prose.mjs .project/plans/plugin/20261225-0706-a-process-names-its-row-by-its-full-key .project/specs/people-roles-and-grants.md` and confirm zero findings.

## Resume

Added `originRowProblem`, deduplicated warnings, and fail-closed validation in `processes.ts`, updated `types/lists.ts`, `docs/plugins/PLUGINS.md`, and `.project/specs/people-roles-and-grants.md`, added tests, and removed the brief.
