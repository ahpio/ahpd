---
title: A list answers a page of rows and the cursor to the next
status: todo
depends: []
layer: "@ahpd/sdk, @ahpd/server"
refs:
  - `[code://packages/sdk/src/plugins/validate.ts](../../../../packages/sdk/src/plugins/validate.ts) - `page` is refused today, until the merged cursor exists`
---

## Objective

A list with many rows answers the first page and a cursor, and a client asks for the next.
A managed list pages by its own order.

## Files

- `UPDATE: packages/sdk/src/lists/channel.ts` - answer a page and a cursor.
- `UPDATE: packages/sdk/src/collections/collections.ts` - page the managed rows.
- `UPDATE: ahpw src/resources/lists/Explorer.tsx` - ask for the next page on scroll.

## Steps

1. Decide the cursor: the last sort value and the id.
2. Lift the refusal of `page` in `checkList`.
3. Page the managed rows after the filter and the sort.
4. Ask for the next page in the explorer.

## Validation

- `packages/sdk/test/collections.test.ts`: 120 rows come in pages of 50 with no row twice.
- A real daemon: a list of 500 rows scrolls.

## Resume

