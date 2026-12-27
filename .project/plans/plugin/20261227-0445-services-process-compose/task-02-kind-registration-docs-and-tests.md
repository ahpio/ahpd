---
title: Process-compose kind adapter, registration, docs, and tests
status: done
depends:
  - task-01-yaml-client-and-sidecar.md
layer: "packages/services"
refs:
  - "[code://packages/services/src/launchd/index.ts#L1-L399](../../../../packages/services/src/launchd/index.ts#L1-L399) - apply-and-restart adapter pattern with pendingApply and allowedUsers guard"
  - "[code://packages/services/src/plugin.ts#L160-L280](../../../../packages/services/src/plugin.ts#L160-L280) - opt-in kind registration and sibling collision check"
  - "[code://packages/services/README.md](../../../../packages/services/README.md) - services setup documentation"
---

## Objective

Implement the opt-in `process-compose` `ServiceKindAdapter`, register it when listed in `kinds`, document VPS setup, and add comprehensive unit and end-to-end tests.

## Files

- `CREATE: packages/services/src/process-compose/index.ts` - `createProcessComposeKind` adapter (`editTakesEffect: 'apply-and-restart'`, mode `0600` writes, `allowedUsers` guard, `baseFiles` `inherited` rows, `file` `owned` rows, `pendingApply`, per-row `POST /process` `apply`/`restart`, guarded `project update` for brand-new rows, `accept` drift, and `--dry-run` checks).
- `UPDATE: packages/services/src/plugin.ts` - register `process-compose` only when explicitly included in `options.kinds`, keeping default OS kinds unchanged.
- `UPDATE: packages/services/src/index.ts` - export `createProcessComposeKind` and `process-compose` helpers.
- `UPDATE: packages/services/README.md` - document `process-compose` VPS setup (Unix socket, `--token-file`, minimum version `1.124.0`, mode `0600` file, `baseFiles` vs `file`, `pendingApply`, `allowedUsers`, and `vault exec`).
- `CREATE: packages/services/test/services-process-compose.test.ts` - test opt-in default, Unix-socket-only (TCP refused), `tokenFile` (`X-PC-Token-Key`), `< 1.124.0` refusal, `fileNames` mismatch -> `watchOnly`, per-row `POST /process` `apply`/`restart`, brand-new row `project update` blocked by sibling `pendingApply`/drift, mode `0600` writes, `baseFiles` `inherited` read-only, comment preservation, `allowedUsers` + `user` refusal, `remoteCommands: false` + `accept`, `vault exec` secrets, unsupported field refusals, and real Unix socket HTTP server integration.

## Steps

1. Implement `packages/services/src/process-compose/index.ts` mirroring the `launchd` `pendingApply` and `allowedUsers` patterns with Unix-socket control and `project update`.
2. Wire opt-in `process-compose` registration in `packages/services/src/plugin.ts` and export it in `packages/services/src/index.ts`.
3. Document `process-compose` setup and security boundaries in `packages/services/README.md`.
4. Add unit and Unix-socket integration tests in `packages/services/test/services-process-compose.test.ts` using `clearFolder`.

## Validation

- Run `pnpm build`, `./node_modules/.bin/tsc -p tsconfig.json --noEmit`, `node scripts/boundary.mjs`, `node scripts/sdk-range.mjs`, and `node tools/i18n-check.mjs`.
- Run `./node_modules/.bin/vitest run packages/services/test packages/deploy/test packages/sdk/test/teardown-check.test.ts` and confirm all tests pass.
