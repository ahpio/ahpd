---
title: Require rowKey on owned instance create and warn on create key mismatch
domain: plugin
status: built
priority: medium
created: 2026-12-25
revalidated: 2026-12-25
requires:
  - plans/plugin/20261225-1001-list-row-secrets-and-binding-check/plan.md
refs:
  - git://9a0102505 - ahpd main after PR #808 merged
  - "[code://packages/sdk/src/lists/channel.ts#L285-L315](../../../../packages/sdk/src/lists/channel.ts#L285-L315) - `resolveRowKeyForCreate` and `secretOwnerOf`"
  - "[code://packages/sdk/src/lists/channel.ts#L1120-L1200](../../../../packages/sdk/src/lists/channel.ts#L1120-L1200) - `create` owner check and key-mismatch handling"
  - "[code://packages/sdk/src/types/lists.ts#L330-L345](../../../../packages/sdk/src/types/lists.ts#L330-L345) - `ListKind.rowKey` JSDoc"
  - "[code://docs/plugins/PLUGINS.md#L980-L1005](../../../../docs/plugins/PLUGINS.md#L980-L1005) - SDK list docs"
---

## Goal

Require `ListKind.rowKey` when a non-root caller creates a row on a kind with person- or team-owned instances.
When `kind.invoke('create')` returns a key different from `rowKey`, keep the row's secrets and warn instead of rolling back secrets for an existing row.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- Read `packages/sdk/src/lists/channel.ts` - confirmed `create` skipped ownership checks on missing or invalid `rowKey`, and threw on a mismatched created key.
- Read `docs/plugins/PLUGINS.md` - confirmed the list section does not yet document `rowKey` or row-secret hooks.

### Runtime path

```
x-ahpd/invokeOperation (create) -> hasOwnedInstance && reader -> resolveRowKeyForCreate -> refuseOwner -> kind.invoke -> warn on key mismatch + commit journal
```

### Gaps

- A non-root caller creating a row without secrets on a kind with owned instances bypasses `refuseOwner` if `rowKey` is missing or returns an invalid key.
- A key mismatch returned by `kind.invoke('create')` rolls back secrets even though the kind already created the row.
- `ListKind.rowKey` and `docs/plugins/PLUGINS.md` do not document the owned-instance `rowKey` requirement.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Require `ListKind.rowKey` for non-root `create` on kinds with person- or team-owned instances, refuse missing or invalid `rowKey`, and leave host-owned, unowned, and root creates unchanged | Softov, 2026-12-25, chose "require `rowKey` for owned instances" over requiring `instance` in every create input or leaving it open | 01 |
| When `kind.invoke('create')` returns a key different from `rowKey`, keep the secrets, commit the journal, and emit a plugin warning naming the kind, both keys, and that it is a kind bug | Softov, 2026-12-25, chose "keep the secrets and warn" over rolling back or removing the row | 01 |

## Proposed architecture

- **Data flow** - On `create`, non-root callers on kinds with owned instances run `resolveRowKeyForCreate` and `refuseOwner` even without secrets.
- **Event flow** - When `made` differs from `plannedCreateKey`, `listChannel` calls `warn(kind, ...)` naming the kind, both keys, and the kind bug, commits the journal, and returns `made`.
- **State flow** - Host-owned and unowned instances, plus root callers (`reader === undefined`), keep their existing `create` behaviour.
- **Layer responsibilities** - `packages/sdk`: `lists/channel.ts`, `types/lists.ts`, `test/list-secrets.test.ts` · `docs`: `docs/plugins/PLUGINS.md`.
- **Source-of-truth files** - [`code://packages/sdk/src/lists/channel.ts`](../../../../packages/sdk/src/lists/channel.ts), [`code://packages/sdk/src/types/lists.ts`](../../../../packages/sdk/src/types/lists.ts), [`code://docs/plugins/PLUGINS.md`](../../../../docs/plugins/PLUGINS.md)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - Enforce owned-instance create rowKey and warn on key mismatch](task-01-owned-create-and-mismatch-warn.md) | done | - |

## Risks and tradeoffs

- A kind with both host and owned instances needs `rowKey` for non-root creates because the host must identify the target instance.
  Document this clearly on `ListKind.rowKey` and in `docs/plugins/PLUGINS.md`.

## Resume state

- **Done so far:** Task 01 completed (2026-12-25).
- **Next action:** None; plan is built.
- **Watch out for:** In `@ahpd/services`, `configure` sending `env` replaces the whole map.
  Its form must always send the full `env` with kept secrets as `""`.

## Final verification checklist

- [x] Non-root `create` on a kind with person- or team-owned instances requires `rowKey`, refuses missing or invalid keys, and enforces `refuseOwner`.
- [x] Host-owned and unowned instances, plus root callers, keep their existing `create` behaviour.
- [x] Key mismatch after `kind.invoke('create')` commits secrets under the planned key and warns with the kind, both keys, and the kind bug.
- [x] `ListKind.rowKey` JSDoc, `docs/plugins/PLUGINS.md`, and tests are updated and all checks pass.
