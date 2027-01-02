---
title: Rows can be grouped by a field
status: todo
depends: []
layer: "@ahpd/sdk, @ahpd/server"
refs:
  - `[code://packages/sdk/src/types/lists.ts#L78-L94](../../../../packages/sdk/src/types/lists.ts#L78-L94) - `ListDisplay`, which takes the new hint`
---

## Objective

A list says `display.groupBy`, the field a client groups rows by.
A client that does not know the hint shows a flat list.

## Files

- `UPDATE: packages/sdk/src/types/lists.ts` - add `groupBy` to `ListDisplay`.
- `UPDATE: packages/sdk/src/plugins/validate.ts` - check `display.groupBy` with the other display fields.
- `UPDATE: packages/sdk/src/collections/definition.ts` - accept it in a definition and check the field exists.
- `UPDATE: ahpw src/resources/lists/Explorer.tsx` - draw one heading for each value.

## Steps

1. Add `groupBy` to `ListDisplay` and to both checks.
2. Send it in the channel's advertised `display`.
3. Group the rows in the explorer, in the order of the sort.
4. Take the todo example's `groupBy` out of the list of gaps.

## Validation

- `packages/sdk/test/collections.test.ts`: serve a definition with `groupBy`, and refuse one that names no field.
- An ahpw test: rows of two groups draw two headings.

## Resume

