---
title: Image deploy strategy for @ahpd/deploy - implemented
date: 2026-12-26
refs:
  - "[code://packages/deploy/package.json](../../../../packages/deploy/package.json)"
  - "[code://packages/deploy/src/types.ts](../../../../packages/deploy/src/types.ts)"
  - "[code://packages/deploy/src/options.ts](../../../../packages/deploy/src/options.ts)"
  - "[code://packages/deploy/src/strategies.ts](../../../../packages/deploy/src/strategies.ts)"
  - "[code://packages/deploy/src/pipeline.ts](../../../../packages/deploy/src/pipeline.ts)"
  - "[code://packages/deploy/src/plugin.ts](../../../../packages/deploy/src/plugin.ts)"
---

`@ahpd/deploy` now supports the `image` strategy to pull OCI images, pin immutable content digests, switch local tags, and roll back offline.
Service unit files are never edited, keeping `remoteCommands: false` intact and `@ahpd/services` completely decoupled from `@ahpd/deploy`.

## What was built

- [`code://packages/deploy/package.json`](../../../../packages/deploy/package.json) - added `"image"` to `strategies` enum (default unchanged) plus `image.runtime`, `image.allowedImages`, and file-only `image.binary` and `image.allowRootfulDaemon`.
- [`code://packages/deploy/src/types.ts`](../../../../packages/deploy/src/types.ts) - added `ImageRuntime`, `DeployImageAuth`, `DeployOptions.image`, `DeployDeclaration.image`, `DeployDeclaration.auth`, and expanded `DeployStrategy`.
- [`code://packages/deploy/src/options.ts`](../../../../packages/deploy/src/options.ts) - added OCI repository and allowlist validation refusing short names, tag/digest version checks, `image` options validation, and `deploy.build` refusal on `image`.
- [`code://packages/deploy/src/strategies.ts`](../../../../packages/deploy/src/strategies.ts) - added Docker/Podman rootless daemon detection, isolated mode-`0700` temp auth via `ahpd vault exec` and `--password-stdin`, pull, `RepoDigests` pinning, tagging, local inspect, and untagging.
- [`code://packages/deploy/src/pipeline.ts`](../../../../packages/deploy/src/pipeline.ts) - wired `image` resolve, fetch, `{image}` argv replacement with `AHPD_IMAGE` env vars, local tag switch, expand-only switch-back, offline rollback, and prune untagging.
- [`code://packages/deploy/src/plugin.ts`](../../../../packages/deploy/src/plugin.ts) - added `image` defaults and expanded `strategy` enums on `deployment`, `release`, and `deployed` schemas to include `"image"`.
- [`code://packages/deploy/README.md`](../../../../packages/deploy/README.md) - documented the `image` strategy, rootless guard, isolated credentials, local tags under `remoteCommands: false`, and new options.

## Verified

- `packages/deploy/test/deploy-image.test.ts` (7 tests) covers OCI validation, allowlists, rootless/rootful guards, isolated auth, `{image}` steps, local tags, prune untagging, offline rollback, and live fields.
- `packages/deploy/test/deploy-core.test.ts`, `deploy-git-artifact.test.ts`, `deploy-live-fields.test.ts`, `packages/services/test/`, and `packages/sdk/test/teardown-check.test.ts` all pass.
- `pnpm build`, `tsc -p tsconfig.json --noEmit`, `scripts/boundary.mjs`, `scripts/sdk-range.mjs`, `tools/i18n-check.mjs`, and `lint-prose.mjs` all pass.

## Departures from the plan

- None.

## Left for later

- Cross-user `systemd` units with `LoadCredential=` (PR 3) and additional service kinds (PR 4).
