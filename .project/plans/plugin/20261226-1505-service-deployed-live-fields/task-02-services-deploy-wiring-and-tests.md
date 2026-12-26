---
title: Wire acceptsFields in services and deployed/deploying fields in deploy
status: done
depends:
  - task-01-sdk-register-list-fields.md
layer: "packages/services, packages/deploy, docs"
refs:
  - "[code://packages/services/src/plugin.ts#L140-L170](../../../../packages/services/src/plugin.ts#L140-L170) - service list registration"
  - "[code://packages/deploy/package.json#L60-L85](../../../../packages/deploy/package.json#L60-L85) - deploy plugin contracts"
  - "[code://packages/deploy/src/plugin.ts#L455-L555](../../../../packages/deploy/src/plugin.ts#L455-L555) - deploy list and operation registration"
  - "[code://packages/deploy/src/store.ts#L45-L80](../../../../packages/deploy/src/store.ts#L45-L80) - currentRelease and deployment records"
  - "[code://docs/plugins/PLUGINS.md](../../../../docs/plugins/PLUGINS.md) - plugin list registration documentation"
---

## Objective

Opt `x-ahpd-services` into external live fields in `@ahpd/services`.
Register `deployed` and `deploying` from `@ahpd/deploy` (without `whoAsked`), stream live updates on deploy or release changes, and update docs and tests.

## Files

- `UPDATE: packages/services/src/plugin.ts` - set `acceptsFields: true` on `registerList` for `x-ahpd-services` without importing or naming `@ahpd/deploy`.
- `UPDATE: packages/deploy/package.json` - add `"listFields": ["deployed", "deploying"]` under `ahpd.contracts`.
- `UPDATE: packages/deploy/src/plugin.ts` - register `deployed` and `deploying` via `host.registerListFields`, read live values from `DeployStore` without `whoAsked`, and call `fieldsHandle.changed(undefined, service)` from `onDeploymentChanged` and `onReleaseChanged`.
- `CREATE: packages/deploy/test/deploy-live-fields.test.ts` - test `deployed` and `deploying` on `service://` rows across idle, active deploy step transitions, completion, failure, rollback (Option A), fallback, and real `@ahpd/services` + `@ahpd/deploy` fold.
- `UPDATE: packages/deploy/test/deploy-core.test.ts` - opt the mock `service` list into `acceptsFields: true`.
- `UPDATE: docs/plugins/PLUGINS.md` - document `ListDeclaration.acceptsFields` and `host.registerListFields`.
- `UPDATE: packages/deploy/README.md` - document `deployed` and `deploying` live fields on `service://` rows.

## Steps

1. Set `acceptsFields: true` on `host.registerList` in `packages/services/src/plugin.ts`.
2. Add `"listFields": ["deployed", "deploying"]` to `ahpd.contracts` in `packages/deploy/package.json`.
3. Define `DEPLOYED_FIELD_SCHEMA` and `DEPLOYING_FIELD_SCHEMA` in `packages/deploy/src/plugin.ts` and call `host.registerListFields` for `x-ahpd-services` (scoped to `options.kinds` when set).
4. Compute `deployed` (`{ releaseId, version, sha, strategy, deployedAt, deploymentId }`) and `deploying` (`{ deploymentId, versionAsked, step, startedAt, rollbackOf? }`) per service in the batch `read` callback, omitting absent fields and excluding `whoAsked`.
5. Call `fieldsHandle.changed(undefined, service)` inside `onDeploymentChanged` and `onReleaseChanged` in `packages/deploy/src/plugin.ts`.
6. Add integration tests in `packages/deploy/test/` and update `docs/plugins/PLUGINS.md` and `packages/deploy/README.md`.

## Validation

- Run `pnpm build`, `./node_modules/.bin/tsc -p tsconfig.json --noEmit`, and `node scripts/boundary.mjs && node scripts/sdk-range.mjs && node tools/i18n-check.mjs`.
- Run `./node_modules/.bin/vitest run packages/sdk/test/list-fields.test.ts packages/services/test packages/deploy/test` and confirm all tests pass.
