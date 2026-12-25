---
title: Tests, documentation, and spec closure for row-narrowed grants
status: done
depends:
  - task-02-list-and-process-enforcement.md
layer: "sdk tests and docs"
refs:
  - "[code://.project/specs/people-roles-and-grants.md](../../../../.project/specs/people-roles-and-grants.md) - grant and role specification"
  - "[code://docs/sdk/USERS.md](../../../../docs/sdk/USERS.md) - user guide for roles and grants"
  - "[code://docs/plugins/PLUGINS.md](../../../../docs/plugins/PLUGINS.md) - plugin lists and grants guide"
---

## Objective

Comprehensive tests cover parsing, non-escalation, visibility, operations, relays, processes, and live permission reconciliation.
Specs, user docs, and `.project/` records reflect the shipped behavior and remove the covered brief.

## Files

- `CREATE: packages/sdk/test/grant-row-patterns.test.ts` - unit and end-to-end tests for parsing, containment, non-escalation, list enforcement, relays, processes, and reconciliation.
- `UPDATE: .project/specs/people-roles-and-grants.md` - add scenarios for row-narrowed grants, containment, and list enforcement.
- `UPDATE: docs/sdk/USERS.md` - document `<subject>:<operation>:<pattern>`, wildcards, non-escalation, and canonical row id reuse.
- `UPDATE: docs/plugins/PLUGINS.md` - document automatic row-narrowed grant enforcement for lists.
- `DELETE: .project/briefs/a-grant-narrows-to-rows.md` - brief covered by this built plan.
- `CREATE: .project/plans/plugin/20261225-0401-a-grant-narrows-to-rows/implemented.md` - implementation and verification record.

## Steps

1. Write `packages/sdk/test/grant-row-patterns.test.ts` covering parsing, containment, non-escalation, snapshots, live updates, reads, operations, delegations, processes, and reconciliation.
2. Update `.project/specs/people-roles-and-grants.md` with scenarios for row-narrowed grants.
3. Update `docs/sdk/USERS.md` and `docs/plugins/PLUGINS.md` with examples, wildcard boundaries, and canonical id reuse behavior.
4. Delete `.project/briefs/a-grant-narrows-to-rows.md`, write `implemented.md`, tick the plan checklist, and set task and plan statuses.

## Validation

- Run `npm test --workspace=@ahpd/sdk -- test/grant-row-patterns.test.ts` and confirm all tests pass.
- Run `node .agents/skills/do-spec/scripts/lint-prose.mjs .project/plans/plugin/20261225-0401-a-grant-narrows-to-rows .project/specs/people-roles-and-grants.md` and confirm zero findings.
- Run `npm run docs:build` and confirm VitePress builds with zero errors.

## Resume

Added `packages/sdk/test/grant-row-patterns.test.ts`, updated `.project/specs/people-roles-and-grants.md`, `docs/sdk/USERS.md`, and `docs/plugins/PLUGINS.md`, deleted the covered brief, and wrote `implemented.md`.
