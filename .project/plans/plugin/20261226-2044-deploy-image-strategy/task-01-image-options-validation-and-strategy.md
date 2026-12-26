---
title: Image options, OCI validation, rootless guard, isolated auth, and strategy
status: done
depends: []
layer: "packages/deploy"
refs:
  - "[code://packages/deploy/src/types.ts#L1-L185](../../../../packages/deploy/src/types.ts#L1-L185) - DeployStrategy, DeployDeclaration, and DeployOptions"
  - "[code://packages/deploy/src/options.ts#L305-L620](../../../../packages/deploy/src/options.ts#L305-L620) - option normalization and deploy declaration validation"
  - "[code://packages/deploy/src/strategies.ts#L1-L274](../../../../packages/deploy/src/strategies.ts#L1-L274) - resolve and fetch strategy functions"
  - "[code://packages/deploy/src/runner.ts#L1-L258](../../../../packages/deploy/src/runner.ts#L1-L258) - detached process runner and vault exec wrapper"
  - "[code://packages/deploy/package.json#L95-L165](../../../../packages/deploy/package.json#L95-L165) - manifest optionsSchema markers"
---

## Objective

Add `image` options, manifest schema markers, OCI reference and allowlist validation, rootless daemon checks, isolated per-deploy registry auth, and image strategy operations in `@ahpd/deploy`.

## Files

- `UPDATE: packages/deploy/package.json` - add `"image"` to `strategies` enum (keeping default `["git", "artifact"]`) and add `image` options (`runtime`, `allowedImages` under `rootOnly: true`; `binary`, `allowRootfulDaemon` under `readOnly: true`).
- `UPDATE: packages/deploy/src/types.ts` - expand `DeployStrategy` to `'git' | 'artifact' | 'image'`, add `DeployImageAuth`, `ImageRuntime`, `DeployOptions['image']`, and `DeployDeclaration.image` / `DeployDeclaration.auth`.
- `UPDATE: packages/deploy/src/options.ts` - validate `image` plugin options, fully-qualified OCI image repositories, `imageAllowed`, OCI tag/digest versions, `deploy.auth`, and refuse `deploy.build` on `image`.
- `UPDATE: packages/deploy/src/strategies.ts` - implement `checkImageDaemonRootless`, `resolveImageRelease`, `fetchImageRelease`, `switchImageTag`, `inspectLocalImage`, `untagImageRelease`, and isolated temp `DOCKER_CONFIG`/`REGISTRY_AUTH_FILE` login via `ahpd vault exec` + `--password-stdin`.
- `UPDATE: packages/deploy/src/index.ts` - export new image option and strategy helpers and types.

## Steps

1. Update `packages/deploy/package.json` to allow `"image"` in `strategies` (default unchanged) and declare `image.runtime`, `image.allowedImages`, `image.binary` (`readOnly`), and `image.allowRootfulDaemon` (`readOnly`, default `false`).
2. Update `packages/deploy/src/types.ts` with `ImageRuntime`, `DeployImageAuth`, `DeployOptions.image`, `DeployDeclaration.image`, `DeployDeclaration.auth`, and `DeployStrategy = 'git' | 'artifact' | 'image'`.
3. Implement `validateImageRepo`, `imageRepoAllowed`, `validateImageVersion`, `localImageRepo`, and `image` option/declaration validation in `packages/deploy/src/options.ts`, refusing short names, bad segments, and `deploy.build` on `image`.
4. Implement rootless daemon detection, isolated temp auth via `ahpd vault exec`, pull, digest inspect, tagging, and untagging in `packages/deploy/src/strategies.ts`.
5. Export the new image helpers and types from `packages/deploy/src/index.ts`.

## Validation

- Run `./node_modules/.bin/tsc -p packages/deploy` and confirm 0 errors.
