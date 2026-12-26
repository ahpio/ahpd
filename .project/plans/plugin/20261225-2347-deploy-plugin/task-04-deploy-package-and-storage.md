---
title: Scaffold deploy package, storage, lock, and untar
status: done
depends:
  - task-03-sdk-live-push-reader-filter.md
layer: "packages/deploy"
refs:
  - "[code://packages/services/package.json](../../../../packages/services/package.json) - workspace plugin manifest, icons, contracts, and rootOnly/readOnly schema conventions"
  - "[code://package.json#L15](../../../../package.json#L15) - workspace build script listing every package"
  - "[code://tsconfig.json#L1-L30](../../../../tsconfig.json#L1-L30) - workspace TypeScript path mappings"
---

## Objective

Create the standalone `packages/deploy` (`@ahpd/deploy`) package with its manifest, option validation, and persistent stores.
Include exclusive per-service locking, startup crash recovery, and a safe zero-dependency tar extractor.

## Files

- `CREATE: packages/deploy/package.json` - package manifest (`grants: operation:invoke, service:get, service:control`), icons, contracts, and `optionsSchema` (Decision 3A + 6).
- `CREATE: packages/deploy/tsconfig.json` - TypeScript project configuration matching sibling plugin packages.
- `CREATE: packages/deploy/icon.svg` - light-theme plugin icon.
- `CREATE: packages/deploy/icon-dark.svg` - dark-theme plugin icon.
- `CREATE: packages/deploy/src/index.ts` - package barrel exporting `apply`, `name`, `title`, `defaults`, and core helpers.
- `CREATE: packages/deploy/src/types.ts` - neutral deploy declaration, `DeploymentRecord`, `ReleaseRecord`, `DeployOptions`, and step outcome types.
- `CREATE: packages/deploy/src/options.ts` - normalize options, validate `stateDir`, `allowedUsers`, `strategies`, `passEnv`, `keep`, `timeouts`, `tools`, and allowlists.
- `CREATE: packages/deploy/src/store.ts` - atomic mode-0600 JSON persistence for `deployments.json` and `releases.json`, startup unknown-outcome recovery, and service folder helpers.
- `CREATE: packages/deploy/src/lock.ts` - per-service `deploy.lock` with exclusive create, active deploy id reporting, and dead-PID stale lock cleanup.
- `CREATE: packages/deploy/src/untar.ts` - zero-dependency tar and `.tar.gz` extractor refusing `..`, absolute paths, symlinks, hardlinks, and special files.
- `UPDATE: package.json:15` - add `tsc -p packages/deploy` to the workspace build script.
- `UPDATE: tsconfig.json:15-25` - add `@ahpd/deploy` path mapping.

## Steps

1. Create `packages/deploy/package.json`, `tsconfig.json`, and light and dark SVG icons following `packages/services`.
2. Wire `packages/deploy` into root `package.json` build script and `tsconfig.json` paths.
3. Define `DeployDeclaration`, `DeploymentRecord`, `ReleaseRecord`, and `DeployOptions` in `packages/deploy/src/types.ts`.
4. Implement option validation in `packages/deploy/src/options.ts`, refusing control characters and `tools.write: 'on'`.
5. Implement atomic mode-0600 `deployments.json` and `releases.json` persistence in `packages/deploy/src/store.ts`.
6. Mark any `running` deployment found on disk at startup as `outcome unknown at <step>` and never resume it.
7. Implement exclusive `deploy.lock` in `packages/deploy/src/lock.ts`, refusing concurrent deploys with the active deploy id.
8. Implement zero-dependency `untar.ts` validating every tar entry before writing and refusing traversal, symlinks, hardlinks, and special files.

## Validation

- Run `tsc -p packages/deploy` and confirm clean compilation.
- Run unit tests covering atomic persistence, startup unknown-outcome recovery, concurrent lock refusal, and malicious tar rejection.

## Resume
