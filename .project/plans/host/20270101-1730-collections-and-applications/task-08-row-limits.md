---
title: A managed row can limit who reads it
status: todo
depends: []
layer: "@ahpd/sdk, @ahpd/server"
refs:
  - `[code://packages/sdk/src/collections/collections.ts](../../../../packages/sdk/src/collections/collections.ts) - the managed kind, which lists every row to a reader of the list`
---

## Objective

A definition says who reads a row: its owner, or anyone who reads the list.
A reader sees only the rows the limit allows.

## Files

- `UPDATE: packages/sdk/src/collections/definition.ts` - accept `read` on a kind.
- `UPDATE: packages/sdk/src/collections/collections.ts` - filter the rows by the caller in `rows.list` and `rows.read`.

## Steps

1. Choose the values: `list` (default) and `owner`.
2. Apply the limit in both `list` and `read`.
3. Apply it to the counts, so a reader cannot learn a hidden row exists.

## Validation

- `packages/sdk/test/collections.test.ts`: give two owners each their own rows, and refuse a read of the other's row.

## Resume

