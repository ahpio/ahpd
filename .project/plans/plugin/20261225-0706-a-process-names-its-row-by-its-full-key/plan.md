---
title: A process names its row by its full key
domain: plugin
status: built
priority: medium
created: 2026-12-25
revalidated: 2026-12-25
changes:
  - specs/people-roles-and-grants.md
refs:
  - git://71985c0b1 - the brief a-process-names-its-row-by-its-full-key
  - "[code://packages/sdk/src/types/lists.ts#L325-L335](../../../../packages/sdk/src/types/lists.ts#L325-L335) - `ListProcess.origin.row`"
  - "[code://packages/sdk/src/lists/processes.ts#L120-L245](../../../../packages/sdk/src/lists/processes.ts#L120-L245) - `rowKeyOf`, `mayReadProcess`, and `stopRequirement`"
  - "[code://packages/sdk/test/grant-row-patterns.test.ts](../../../../packages/sdk/test/grant-row-patterns.test.ts) - row-narrowed process tests"
---

## Goal

Every process linked to a row names that row by its full canonical key (`<instance>/<id>` on a list with instances, `<id>` otherwise) in `ListProcess.origin.row`.
The host checks `origin.row` against the list shape before using it for row-narrowed reads or stops.
Malformed keys fail closed to unscoped grants and report one plugin warning.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- Read `packages/sdk/src/lists/processes.ts` lines 80-310 - verified `rowKeyOf` takes `process.origin.row` unchecked when the host did not start the process.
- Read `packages/sdk/test/list-instances.test.ts` - confirmed canonical row keys on instance lists have exact `<instance>/<id>` form.

### Runtime path

```
kind.processes.list/read -> rowKeyOf(list, kind, uri, process) -> originRowProblem -> mayReadProcess / stopRequirement
```

### Gaps

- `rowKeyOf` accepts any non-empty `origin.row` without verifying `<instance>/<id>` versus `<id>` against `list.instances`.
- A bare id on an instance list lets `<list>:get:<id>` match across instances and hides the process from `<list>:get:<instance>/*`.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Fail closed on malformed `origin.row`: treat as unscoped (`<list>:get`) and log one plugin warning | (defaulted: only safe option; host cannot infer instance for external processes and ignoring leaks across instances) | 01 |
| Keep processes with no `origin.row` scoped to unscoped `<list>:get` | (defaulted: already shipped behavior from PR #802) | 01 |

## Proposed architecture

- **Data flow** - `originRowProblem(list, row)` checks segment count, non-empty segments, no `.` or `..`, and no whitespace, control characters, or `:`.
- **Event flow** - `changed` passes the validated row key to `send`, so live process events fail closed identically to snapshots and reads.
- **State flow** - `warnedOrigin` deduplicates malformed `origin.row` warnings per `(kind, processId, row)` on `kind.problem` and `onProblem`.
- **Layer responsibilities** - `packages/sdk`: `ListProcess` type docs, `processesChannel` validation, tests, spec, and plugin docs.
- **Source-of-truth files** - [`code://packages/sdk/src/lists/processes.ts`](../../../../packages/sdk/src/lists/processes.ts), [`code://packages/sdk/src/types/lists.ts`](../../../../packages/sdk/src/types/lists.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - Validate process origin row key](task-01-validate-process-origin-row.md) | done | - |

## Risks and tradeoffs

- Bare id on an instance list hides the process from narrowed readers - fails closed and logs a clear `<instance>/<id>` warning.

## Resume state

- **Done so far:** Task 01 completed (2026-12-25).
- **Next action:** None; plan is built.
- **Watch out for:** Host-recorded `rowsByUri` still takes precedence for processes started by `listChannel`.

## Final verification checklist

- [x] `originRowProblem` validates `<instance>/<id>` on instance lists and `<id>` on plain lists.
- [x] Malformed `origin.row` fails closed to unscoped `<list>:get` and logs a plugin warning once.
- [x] Tests, docs, spec, `tsc`, prose lint, and VitePress build pass.
