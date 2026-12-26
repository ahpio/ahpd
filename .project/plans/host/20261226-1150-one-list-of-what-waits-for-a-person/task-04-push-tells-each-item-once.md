---
title: Push tells each item once
status: done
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
- `UPDATE: packages/push/README.md` - when a waiting call is told.
- `UPDATE: packages/push/i18n/pt.json` - the two new keys, the old ask key gone.
- `UPDATE: packages/push/i18n/es.json` - the two new keys, the old ask key gone.

## Steps

1. Tell the owner's devices once when a scheduled or plugin item starts waiting.
2. Stop telling a scheduled call's `asking` state, which the item now tells.
3. Stop a retry once the item no longer waits.

## Validation

- `packages/push/test/plugin.test.ts` passes.

## Resume

Done 2026-12-26.
On a host with people, push tells nobody of an item that the host or a plugin owns.
The retry stop reads the item's state; no test drives a retry, as the sender's own tests cover `due`.
