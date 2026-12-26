---
title: Live deployed and deploying fields on service rows - implemented
date: 2026-12-26
refs:
  - "[code://packages/sdk/src/types/lists.ts](../../../../packages/sdk/src/types/lists.ts)"
  - "[code://packages/sdk/src/types/plugin.ts](../../../../packages/sdk/src/types/plugin.ts)"
  - "[code://packages/sdk/src/plugins/validate.ts](../../../../packages/sdk/src/plugins/validate.ts)"
  - "[code://packages/sdk/src/plugins/plugins.ts](../../../../packages/sdk/src/plugins/plugins.ts)"
  - "[code://packages/sdk/src/lists/channel.ts](../../../../packages/sdk/src/lists/channel.ts)"
  - "[code://packages/services/src/plugin.ts](../../../../packages/services/src/plugin.ts)"
  - "[code://packages/deploy/src/plugin.ts](../../../../packages/deploy/src/plugin.ts)"
---

Clients reading `x-ahpd-services://` or `service://<name>` now see live read-only `deployed` and `deploying` status directly on service rows whenever `@ahpd/deploy` is loaded.
`@ahpd/services` opts its list into external fields through `acceptsFields: true` and still never imports or names `@ahpd/deploy`.

## What was built

- [`code://packages/sdk/src/types/lists.ts`](../../../../packages/sdk/src/types/lists.ts) - added `ListDeclaration.acceptsFields`, `ListFieldRow`, `ListFields`, `ListFieldsHandle`, `ServedListFields`, and `ServedList.fields`.
- [`code://packages/sdk/src/types/plugin.ts`](../../../../packages/sdk/src/types/plugin.ts) - added `PluginHost.registerListFields`, `Contribution.listFields`, and `contracts.listFields`.
- [`code://packages/sdk/src/types/index.ts`](../../../../packages/sdk/src/types/index.ts) - exported `ListFieldRow`, `ListFields`, `ListFieldsHandle`, and `ServedListFields`.
- [`code://packages/sdk/src/plugins/validate.ts`](../../../../packages/sdk/src/plugins/validate.ts) - validated `acceptsFields` in `checkList` and added `checkListFields`.
- [`code://packages/sdk/src/plugins/plugins.ts`](../../../../packages/sdk/src/plugins/plugins.ts) - implemented `registerListFields` with `contracts.listFields` checks, enforced owning-declaration `acceptsFields: true` in `fold()`, and dropped field collisions with warnings.
- [`code://packages/sdk/src/lists/channel.ts`](../../../../packages/sdk/src/lists/channel.ts) - projected added live schemas, refused writes in `create` and `update`, batch-read frozen row references, isolated errors, and wired `changed(instance, id)`.
- [`code://packages/services/src/plugin.ts`](../../../../packages/services/src/plugin.ts) - set `acceptsFields: true` on the `service` list declaration.
- [`code://packages/deploy/package.json`](../../../../packages/deploy/package.json) - declared `"listFields": ["deployed", "deploying"]` under `ahpd.contracts`.
- [`code://packages/deploy/src/plugin.ts`](../../../../packages/deploy/src/plugin.ts) - registered `deployed` and `deploying` without `whoAsked`, resolved rollback timestamps from the latest switching deployment, and refreshed service rows on changes.
- [`code://docs/plugins/PLUGINS.md`](../../../../docs/plugins/PLUGINS.md) and [`code://packages/deploy/README.md`](../../../../packages/deploy/README.md) - documented `acceptsFields`, `registerListFields`, `contracts.listFields`, and the `deployed` and `deploying` fields.

## Verified

- `packages/sdk/test/list-fields.test.ts` (11 tests) covers opt-in gating, load order, schema projection, write refusal, frozen batch rows, collisions, errors, live updates, and contracts.
- `packages/deploy/test/deploy-live-fields.test.ts` (6 tests) covers idle omission, live step streaming, `whoAsked` omission, failed deploys, Option A rollback, release fallback, and plugin folding.
- Existing SDK (`list-added-operations`, `list-row-operations`, `list-runtime`, `list-secrets`, `plugins-close`, `teardown-check`), `@ahpd/services`, and `@ahpd/deploy` suites all pass.
- `pnpm build`, `tsc -p tsconfig.json --noEmit`, `scripts/boundary.mjs`, `scripts/sdk-range.mjs`, `tools/i18n-check.mjs`, and `do-spec/scripts/lint-prose.mjs` all pass.

## Departures from the plan

- None.

## Left for later

- Remaining deferred items from `@ahpd/deploy` (`image` strategy, cross-user `systemd` units with `LoadCredential=`, additional service kinds) proceed as separate PRs 2 through 4.
