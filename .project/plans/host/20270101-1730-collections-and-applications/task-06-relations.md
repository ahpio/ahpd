---
title: A kind can name a relation to another list
status: todo
depends: []
layer: "@ahpd/sdk, @ahpd/server"
refs:
  - `[code://packages/sdk/src/types/lists.ts#L196-L206](../../../../packages/sdk/src/types/lists.ts#L196-L206) - `ListRelation`, which a plugin's kind can already declare`
---

## Objective

A definition's kind names a relation, such as a task's group, and the host serves it as a plugin's kind does.
A client follows it from a row to the related rows.

## Files

- `UPDATE: packages/sdk/src/collections/definition.ts` - accept and check `relations` on a kind.
- `UPDATE: packages/sdk/src/collections/collections.ts` - pass them to the served kind.
- `UPDATE: ahpw src/resources/lists/Page.tsx` - show the related rows on a row's page.

## Steps

1. Check that the other list exists in the same definition, or is a list the host serves.
2. Pass `relations` to `ServedListKind`.
3. Read how the channel answers a relation, and draw it.

## Validation

- `packages/sdk/test/collections.test.ts`: serve a relation to a list of the same definition, and refuse one to a missing list.

## Resume

