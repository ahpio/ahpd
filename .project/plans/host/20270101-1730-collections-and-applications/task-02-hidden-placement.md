---
title: A list may declare no shortcut
status: done
depends: []
layer: "@ahpd/sdk"
refs:
  - "[code://packages/sdk/src/types/lists.ts](../../../../packages/sdk/src/types/lists.ts) - `ListPlacement`"
---

## Objective

`display.placement: 'hidden'` passes the check, and a client that reads it mounts no shortcut.

## Files

- `UPDATE: packages/sdk/src/types/lists.ts` - add `hidden` to `ListPlacement`.
- `UPDATE: packages/sdk/src/plugins/validate.ts` - accept `hidden`.

## Steps

1. Add the value and its words.
2. Accept it in `checkList`.

## Validation

- `packages/sdk/test/collections.test.ts` uses it in a definition.

## Resume

Done 2027-01-01. The client half is in the ahpw plan.
