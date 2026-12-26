---
title: Enforce per-reader row visibility on live list pushes
status: done
depends:
  - task-02-services-tools-option.md
layer: "packages/sdk"
refs:
  - "[code://packages/sdk/src/lists/channel.ts#L750-L860](../../../../packages/sdk/src/lists/channel.ts#L750-L860) - changed and instanceMoved push paths"
---

## Objective

Ensure `changed` and `instanceMoved` in `packages/sdk/src/lists/channel.ts` respect a kind's per-reader `rows.read` and `rows.list` filtering, matching `snapshot`, direct reads, and `reconcile`.

## Files

- `UPDATE: packages/sdk/src/lists/channel.ts:750-860` - check per-reader visibility via `kind.rows.read` in `changed` and `kind.rows.list` in `instanceMoved`, cached per reader id.
- `UPDATE: packages/sdk/test/lists.test.ts` - add a test verifying a subscriber whose `rows.read`/`rows.list` filters out a row receives no live `added`/`changed` push for it.

## Steps

1. Update `changed` in `packages/sdk/src/lists/channel.ts` to verify `kind.rows.read(id, instance, one.reader)` for non-root subscribers, cached per reader id.
2. Update `instanceMoved` in `packages/sdk/src/lists/channel.ts` to check per-reader visibility via `kind.rows.list(query, id, one.reader)` for non-root subscribers.
3. Add an SDK unit test in `packages/sdk/test/lists.test.ts` verifying filtered rows are withheld from both snapshots and live updates.

## Validation

- Run `vitest` on `packages/sdk/test/lists.test.ts`.
- Commit this task as Commit 3 before building `@ahpd/deploy`.

## Resume
