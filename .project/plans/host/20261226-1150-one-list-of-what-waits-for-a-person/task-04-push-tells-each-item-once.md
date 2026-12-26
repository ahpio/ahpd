---
title: Push tells each item once
status: todo
depends: [task-01-the-list-its-grant-and-its-commands.md]
layer: "push"
refs:
  - "[code://packages/push/src/plugin.ts](../../../../packages/push/src/plugin.ts) - the notices"
---

## Objective

Push sends one notice per waiting sessionless item, and none for a session item, whose session already says it needs input.

## Files

- `UPDATE: packages/push/src/plugin.ts` - a notice on `approval` for a scheduled or plugin item; `scheduled_call` tells outcomes alone.
- `UPDATE: packages/push/test/plugin.test.ts` - one notice per item, none for a session item, no retry after an answer.

## Steps

1. Tell the owner's devices once when a scheduled or plugin item starts waiting.
2. Stop telling a scheduled call's `asking` state, which the item now tells.
3. Stop a retry once the item no longer waits.

## Validation

- `packages/push/test/plugin.test.ts` passes.

## Resume

