---
title: Fold the two #809 SDK follow-ups as Commit 1
status: done
depends: []
layer: "sdk and docs"
refs:
  - "[code://packages/sdk/src/types/lists.ts#L331-L348](../../../../packages/sdk/src/types/lists.ts#L331-L348) - `ListKind.rowKey` JSDoc"
  - "[code://packages/sdk/src/lists/channel.ts#L1145-L1195](../../../../packages/sdk/src/lists/channel.ts#L1145-L1195) - `listChannel` create path"
  - "[code://docs/plugins/PLUGINS.md#L984-L986](../../../../docs/plugins/PLUGINS.md#L984-L986) - SDK list docs"
  - "[code://packages/sdk/test/list-secrets.test.ts](../../../../packages/sdk/test/list-secrets.test.ts) - list create tests"
---

## Objective

Clarify `ListKind.rowKey` docs for kinds with owned instances and emit the create key-mismatch warning on non-secret owned creates too.

## Files

- `UPDATE: packages/sdk/src/types/lists.ts:331-348` - clarify `rowKey` is needed for any non-root create on a kind with owned instances, even when targeting a host or unowned instance.
- `UPDATE: docs/plugins/PLUGINS.md:984-986` - update the SDK list docs with the same `rowKey` rule.
- `UPDATE: packages/sdk/src/lists/channel.ts:1145-1195` - keep `plannedCreateKey` on owned creates without secrets so key mismatch emits the kind-bug warning.
- `UPDATE: packages/sdk/test/list-secrets.test.ts` - add a test verifying the kind-bug warning on an owned-instance create without secrets.

## Steps

1. Update `ListKind.rowKey` JSDoc in `packages/sdk/src/types/lists.ts` and `docs/plugins/PLUGINS.md`.
2. Set `plannedCreateKey = candidate` on the non-secret owned-instance create path in `packages/sdk/src/lists/channel.ts`.
3. Adjust the mismatch warning text when a create moves no secrets so it does not mention keeping secrets.
4. Add a test in `packages/sdk/test/list-secrets.test.ts` for mismatch warnings on non-secret owned creates.
5. Commit these SDK changes as Commit 1 on the PR branch.

## Validation

- Run `npx vitest run packages/sdk/test/list-secrets.test.ts packages/sdk/test/list-instances.test.ts`.
- Run `npx tsc -p packages/sdk` and `npx vitepress build docs`.

## Resume

Done in commit `c7c1fe9d3`.
Updated `rowKey` wording in SDK types and docs, preserved `plannedCreateKey` on non-secret owned creates, and added the mismatch warning test.
