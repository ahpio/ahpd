---
title: A row has operations of its own
domain: plugin
status: built
priority: high
created: 2026-12-25
revalidated: 2026-12-25
refs:
  - git://da136b262 - the brief a-row-has-operations-of-its-own
  - "[code://packages/sdk/src/types/kinds.ts#L49-L139](../../../../packages/sdk/src/types/kinds.ts#L49-L139) - `KindOperation`, `ChannelOperation`, and `Operation`"
  - "[code://packages/sdk/src/types/lists.ts#L195-L300](../../../../packages/sdk/src/types/lists.ts#L195-L300) - `ListKind` and `ServedListKind`"
  - "[code://packages/sdk/src/lists/channel.ts#L315-L760](../../../../packages/sdk/src/lists/channel.ts#L315-L760) - `listChannel`, `ServedRow`, `offers`, and `run`"
  - "[code://packages/sdk/src/kinds/operations.ts#L221-L595](../../../../packages/sdk/src/kinds/operations.ts#L221-L595) - `OperationChannel`, `invokeOperation`, and `pluginOperationChannels`"
  - "[code://packages/sdk/src/plugins/validate.ts#L475-L495](../../../../packages/sdk/src/plugins/validate.ts#L475-L495) - `checkChannel` operations hooks"
  - "[code://packages/sdk/src/plugins/validate.ts#L1305-L1386](../../../../packages/sdk/src/plugins/validate.ts#L1305-L1386) - `checkListKind`"
---

## Goal

A list kind can expose operations specific to an individual row, each with its own input schema, confirmation, `long` flag, and explicit permission grant.
The host serves those definitions on each row and routes their invocation through the same authorization, schema validation, and process lifecycle as shared kind operations.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `grep -n "operations\|offered\|registerKind" packages/sdk/src/` - confirmed `listChannel` builds `ServedRow.operations` from kind-level declarations alone and `invokeOperation` resolves operations via static `channel.operations()`.
- `grep -rn "registerKind" packages/sdk/src/plugins/` - confirmed `registerKind` spreads `...kind` onto `ServedListKind` after `checkListKind`.

### Runtime path

```
rowOperations(row) -> validate & drop bad entries -> ServedRow { operations, rowOperations } -> invokeOperation -> channel.operation(id, target, reader) -> authorize & validate input -> kind.invoke
```

### Gaps

- `ListKind` has no `rowOperations?(row)` callback.
- `ServedRow` carries only `operations: string[]`, with no per-row operation definitions.
- `OperationChannel` and `invokeOperation` resolve operations only from static `channel.operations()`, with no target-aware lookup.
- `listChannel`'s `run` checks `kind.operations` instead of `operation.long` to start long processes.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Provide per-row operations through an optional `rowOperations?(row)` callback on `registerKind` | User, 2026-12-24, confirmed option 1A | 01 |
| Keep `row.operations: string[]` as the full offered ID list and add `row.rowOperations` carrying full definitions of row-own operations | User, 2026-12-24, confirmed option 2A | 01 |
| Format row operation IDs as `<kind>/<id>` with no forced `action.` prefix, rejecting reserved host IDs and kind/added collisions | User, 2026-12-24, confirmed option 3A | 01 |
| Require an explicit dedicated `grant` scoped to the list's own subject (`<list>:<operation>`, never omitted, never wildcard, group, or a built-in read/write group operation such as `get` or `put`) on every row operation | User, 2026-12-24, confirmed option 4A-strict and tightened in PR #801 review via `groupOf` | 01 |
| Isolate invalid or throwing row operations by warning and dropping bad entries without breaking the list | (defaulted: matches `listedOperations` failure isolation) | 01 |

## Proposed architecture

- **Data flow** - `listChannel` runs `kind.rowOperations(row)` after live fields merge into `record`. It validates each entry, appends IDs to `row.operations`, and attaches definitions to `row.rowOperations`.
- **Event flow** - `handle.changed(instance, id)` re-reads the row and re-evaluates `rowOperations(row)`, pushing updated definitions in `<scheme>/changed`.
- **State flow** - `OperationChannel.operation?(operationId, target, reader)` resolves kind-level or row-level operations for both `authorize` and `handle` in `invokeOperation`.
- **Layer responsibilities** - `packages/sdk`: `types/lists.ts`, `kinds/operations.ts`, `lists/channel.ts`, `plugins/validate.ts`, `index.ts`.
- **Source-of-truth files** - [`code://packages/sdk/src/types/lists.ts`](../../../../packages/sdk/src/types/lists.ts), [`code://packages/sdk/src/lists/channel.ts`](../../../../packages/sdk/src/lists/channel.ts), [`code://packages/sdk/src/kinds/operations.ts`](../../../../packages/sdk/src/kinds/operations.ts), [`code://packages/sdk/src/plugins/validate.ts`](../../../../packages/sdk/src/plugins/validate.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - Add rowOperations to SDK lists and invokeOperation](task-01-sdk-row-operations.md) | done | - |
| [02 - Add tests and update docs](task-02-tests-and-docs.md) | done | 01 |

## Risks and tradeoffs

- Relay and instance isolation - `invokeOperation` resolves the target row's grant before `resolveRelay`, then checks `effectiveReader` grants and `channel.offers` so instance ownership holds.
- Long row operations - a row returning `long: true` when its kind declares no `processes` must be dropped and warned rather than running synchronously.

## Resume state

- **Done so far:** Tasks 01 and 02 completed 2026-12-25; see [implemented.md](implemented.md).
- **Next action:** None; plan is built.
- **Watch out for:** Do not forget to forward `operation` in `pluginOperationChannels`, check `operation.long === true` in `listChannel.run`, and run `users-read-census.test.ts` (if touched) and `strippable.test.ts`.

## Final verification checklist

- [x] `ListKind.rowOperations?(row)` is declared and validated by `checkListKind`.
- [x] `ServedRow.rowOperations` exposes validated row-own definitions and `ServedRow.operations` lists their IDs.
- [x] Reserved IDs, collisions, duplicates, missing or cross-subject or group/wildcard grants, and `long: true` without `processes` are dropped and warned.
- [x] `invokeOperation` authorizes, validates `input`, enforces `offers` and instance ownership, supports `actsFor`/delegations, and runs `long: true` processes for row operations.
- [x] All SDK and server list tests, `tsc`, `boundary.mjs`, `strippable.test.ts`, `teardown-check.test.ts`, `lint-prose.mjs`, and `vitepress build docs` pass.
