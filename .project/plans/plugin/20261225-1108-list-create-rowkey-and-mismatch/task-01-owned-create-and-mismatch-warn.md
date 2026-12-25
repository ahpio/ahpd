---
title: Enforce owned-instance create rowKey and warn on key mismatch
status: done
depends: []
layer: "sdk and docs"
refs:
  - "[code://packages/sdk/src/lists/channel.ts](../../../../packages/sdk/src/lists/channel.ts) - `listChannel` create handling"
  - "[code://packages/sdk/src/types/lists.ts](../../../../packages/sdk/src/types/lists.ts) - `ListKind.rowKey`"
  - "[code://docs/plugins/PLUGINS.md](../../../../docs/plugins/PLUGINS.md) - SDK list docs"
  - "[code://packages/sdk/test/list-secrets.test.ts](../../../../packages/sdk/test/list-secrets.test.ts) - list secret and create tests"
---

## Objective

Non-root creates on kinds with owned instances require a valid `rowKey` and pass `refuseOwner`.
Create key mismatches keep secrets under the planned key and emit a plugin warning.

## Files

- `UPDATE: packages/sdk/src/lists/channel.ts:285-320` - generalize `resolveRowKeyForCreate` reason message and add `hasOwnedInstance`.
- `UPDATE: packages/sdk/src/lists/channel.ts:1120-1200` - require `rowKey` and enforce `refuseOwner` on non-root owned-instance creates, and keep secrets plus warn on create key mismatch.
- `UPDATE: packages/sdk/src/types/lists.ts:330-345` - document the owned-instance `rowKey` requirement on `ListKind.rowKey`.
- `UPDATE: docs/plugins/PLUGINS.md:980-1005` - document list row secrets, `rowKey` on owned instances, and key-mismatch warnings.
- `UPDATE: packages/sdk/test/list-secrets.test.ts` - test owned-instance create with and without `rowKey`, invalid `rowKey`, team member, Ana, root, host-only unchanged, and key-mismatch keep-and-warn.

## Steps

1. Update `create` in `packages/sdk/src/lists/channel.ts` to require a valid `rowKey` and call `refuseOwner` on kinds with owned instances.
2. Replace the `made !== plannedCreateKey` throw in `packages/sdk/src/lists/channel.ts` with `warn` and journal commit.
3. Update `ListKind.rowKey` JSDoc in `packages/sdk/src/types/lists.ts` and SDK list docs in `docs/plugins/PLUGINS.md`.
4. Add owned-instance create tests and update the mismatch test in `packages/sdk/test/list-secrets.test.ts`.

## Validation

- Run `npx vitest run packages/sdk/test/list-secrets.test.ts packages/sdk/test/list-instances.test.ts packages/sdk/test/list-channel.test.ts packages/sdk/test/list-connector-instances.test.ts`.
- Run `npx tsc -p packages/sdk`, `npx tsc -p tsconfig.json --noEmit`, `npx vitepress build docs`, and `lint-prose.mjs`.

## Resume

Implemented owned-instance `rowKey` requirement on non-root `create`, key-mismatch keep-and-warn behaviour, JSDoc and `PLUGINS.md` updates, and tests.
