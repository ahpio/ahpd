---
title: Image pipeline switch, offline rollback, prune, schemas, docs, and tests
status: done
depends:
  - task-01-image-options-validation-and-strategy.md
layer: "packages/deploy"
refs:
  - "[code://packages/deploy/src/pipeline.ts#L100-L704](../../../../packages/deploy/src/pipeline.ts#L100-L704) - executeDeploy, executeRollback, runCommandStep, runHealthCheck, and pruneOldReleases"
  - "[code://packages/deploy/src/plugin.ts#L30-L240](../../../../packages/deploy/src/plugin.ts#L30-L240) - plugin defaults, overrides, and deployment/release/deployed schemas"
  - "[code://packages/deploy/README.md](../../../../packages/deploy/README.md) - deploy plugin documentation and options table"
---

## Objective

Wire the `image` strategy end-to-end through deploy, `{image}` step substitution, local-tag switch, offline rollback, and prune untagging, update schemas and README, and add thorough tests.

## Files

- `UPDATE: packages/deploy/src/pipeline.ts` - integrate `image` resolve/fetch/switch, `AHPD_IMAGE`/`AHPD_IMAGE_DIGEST` env plus exact `{image}` argv token replacement on `beforeSwitch` and `check`, offline image rollback with rootless check, expand-only switch-back retagging, and `prune` per-release untagging.
- `UPDATE: packages/deploy/src/plugin.ts` - add `image` default options, runtime binary override for tests, and `"image"` in `DEPLOYMENT_SCHEMA`, `RELEASE_SCHEMA`, and `DEPLOYED_FIELD_SCHEMA` strategy enums.
- `UPDATE: packages/deploy/README.md` - document `image` strategy, local `:current` tag usage under `remoteCommands: false`, rootless daemon requirement and `allowRootfulDaemon`, `image.binary`, `image.allowedImages`, and isolated vault-backed `deploy.auth`.
- `CREATE: packages/deploy/test/deploy-image.test.ts` - test OCI validation, allowlist, rootless vs rootful refusal and `allowRootfulDaemon` opt-in, isolated `DOCKER_CONFIG`/`REGISTRY_AUTH_FILE` and `deploy.auth` via `vault exec`, `build` refusal, `beforeSwitch`/`check` `{image}` substitution, local tagging without unit edits, expand-only switch-back, offline rollback, `prune` untagging, and `deployed.strategy: "image"` on `service://`.

## Steps

1. Update `packages/deploy/src/pipeline.ts` to run `image` resolve, fetch, `{image}` step substitution, tag switch, offline rollback, and prune untagging.
2. Update `packages/deploy/src/plugin.ts` with `image` defaults, optional `imageBin` test override, and `"image"` in `DEPLOYMENT_SCHEMA`, `RELEASE_SCHEMA`, and `DEPLOYED_FIELD_SCHEMA`.
3. Update `packages/deploy/README.md` with the `image` strategy guide, security rules (`allowRootfulDaemon` beside `allowedUsers`, `remoteCommands: false`, isolated auth), and updated options table.
4. Write comprehensive tests in `packages/deploy/test/deploy-image.test.ts` using `clearFolder` and fake docker/podman CLI binaries to test every code path end-to-end.

## Validation

- Run `pnpm build`, `./node_modules/.bin/tsc -p tsconfig.json --noEmit`, `node scripts/boundary.mjs`, `node scripts/sdk-range.mjs`, and `node tools/i18n-check.mjs`.
- Run `./node_modules/.bin/vitest run packages/deploy/test packages/services/test packages/sdk/test/teardown-check.test.ts` and confirm all tests pass.
