---
title: Require rowKey on owned instance create and warn on create key mismatch - implemented
date: 2026-12-25
refs:
  - git://9a0102505
  - "[code://packages/sdk/src/lists/channel.ts](../../../../packages/sdk/src/lists/channel.ts)"
  - "[code://packages/sdk/src/types/lists.ts](../../../../packages/sdk/src/types/lists.ts)"
  - "[code://docs/plugins/PLUGINS.md](../../../../docs/plugins/PLUGINS.md)"
  - "[code://packages/sdk/test/list-secrets.test.ts](../../../../packages/sdk/test/list-secrets.test.ts)"
---

Non-root `create` calls on kinds with person- or team-owned instances now require a valid `rowKey` hook and pass `refuseOwner`.
When `kind.invoke('create')` returns a different key than `rowKey`, the host keeps the secrets under the planned key and emits a plugin warning.

## What was built

- [`code://packages/sdk/src/lists/channel.ts`](../../../../packages/sdk/src/lists/channel.ts) - required `rowKey` and ran `refuseOwner` on non-root creates for kinds with owned instances, refused invalid keys, and warned plus committed on create key mismatch.
- [`code://packages/sdk/src/types/lists.ts`](../../../../packages/sdk/src/types/lists.ts) - documented the owned-instance `rowKey` requirement and mismatch warning on `ListKind.rowKey`.
- [`code://docs/plugins/PLUGINS.md`](../../../../docs/plugins/PLUGINS.md) - documented list row secrets, `rowKey` on owned instances, and create key-mismatch warnings.
- [`code://packages/sdk/test/list-secrets.test.ts`](../../../../packages/sdk/test/list-secrets.test.ts) - added owned-instance create tests (with/without `rowKey`, invalid `rowKey`, Ana, team member, root, host-only unchanged) and updated the key-mismatch test.

## Verified

- `packages/sdk/test/list-secrets.test.ts`, `list-instances.test.ts`, `list-channel.test.ts`, `list-connector-instances.test.ts`, `list-row-operations.test.ts`, `list-runtime.test.ts`, `list-caller.test.ts`, `plugin-lists.test.ts`, `teardown-check.test.ts`, and `strippable.test.ts` passed.
- `tsc -p packages/sdk`, `tsc -p tsconfig.json --noEmit`, `boundary.mjs`, `sdk-range.mjs`, `lint-prose.mjs`, `plans.mjs`, and `vitepress build docs` passed.

## Departures from the plan

- None.

## Left for later

- In `@ahpd/services`, `configure` must always send the full `env` map (kept secrets as `""`) because sending `env` replaces the whole map.
