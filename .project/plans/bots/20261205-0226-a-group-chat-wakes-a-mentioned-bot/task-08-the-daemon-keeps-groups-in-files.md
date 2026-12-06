---
title: The daemon keeps groups in files
status: todo
depends:
  - task-02-a-group-chat-is-a-session.md
layer: "packages/server"
refs:
  - "[code://packages/server/src/resourceannotationstore.ts](../../../../packages/server/src/resourceannotationstore.ts) - `fileResourceAnnotations`, the file store `fileGroups` copies"
  - "[code://packages/server/src/commands/run.ts#L1707](../../../../packages/server/src/commands/run.ts#L1707) - where the daemon hands the host its file stores"
---

## Objective

The daemon serves group chats with `fileGroups()`, one file for each group under `<configDir>/groups/`. A plugin's `registerGroups(store, 'replace')` takes the daemon's store over.

## Files

- `CREATE: packages/server/src/groupstore.ts` - `fileGroups()`: one JSON-lines file for each group, its head and its participants first.
- `UPDATE: packages/server/src/commands/run.ts:1707` - hand the host `groups: fileGroups(...)` beside its other file stores.
- `CREATE: packages/server/test/groupstore.test.ts` - the cases of the file store.

## Steps

1. Write `fileGroups()` in the shape of `fileResourceAnnotations`: a folder, a file for each group, and `onProblem`.
2. Name each file by a hash of the group id, so any id makes a safe name.
3. Append each message as one line, and write a change of participants as a line too.
4. Report a line that does not parse with `onProblem`, and keep the lines around it.
5. Hand the store to the host in `commands/run.ts`, so a daemon serves groups with no plugin.

## Validation

- `packages/server/test/groupstore.test.ts`: a group written and read again, its participants as last written, and its messages in order.
- A case checks that a restart of the store reads the same group.
- A case: the store reports a broken line and keeps the lines around it.
- `node tools/test-run.mjs packages/server` passes.

## Resume
