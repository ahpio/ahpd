---
title: A row can open its link
status: todo
depends: []
layer: "@ahpd/sdk, @ahpd/server"
refs:
  - `[code://packages/sdk/src/plugins/validate.ts#L1353-L1361](../../../../packages/sdk/src/plugins/validate.ts#L1353-L1361) - the check of `open`, which names detail and session only`
---

## Objective

A list says `open: { kind: 'link', field }`, and a click on a row opens the URL in that field.
The field holds a web address, and a client opens it outside the page.

## Files

- `UPDATE: packages/sdk/src/types/lists.ts` - add `link` to `ListOpen`.
- `UPDATE: packages/sdk/src/plugins/validate.ts` - accept `link` and check it names a field.
- `UPDATE: packages/sdk/src/collections/definition.ts` - accept `open` in a definition.
- `UPDATE: ahpw src/resources/lists/Explorer.tsx` - open the address.

## Steps

1. Add the kind and its check.
2. Pass `open` from a definition to its served list.
3. Open only an `http` or `https` address, and refuse the rest in the client.
4. Put `open` back in the video example.

## Validation

- `packages/sdk/test/collections.test.ts`: serve `open` with `link`.
- An ahpw test: a `javascript:` address does not open.

## Resume

