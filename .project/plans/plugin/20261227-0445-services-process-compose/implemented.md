---
title: Opt-in process-compose service kind in @ahpd/services - implemented
date: 2026-12-27
refs:
  - "[code://packages/services/package.json](../../../../packages/services/package.json) - yaml 2.9.0 dependency, process-compose contract, and readOnly processCompose options"
  - "[code://packages/services/src/process-compose/yaml.ts](../../../../packages/services/src/process-compose/yaml.ts) - comment-preserving YAML reader/writer and ProcessConfig builder"
  - "[code://packages/services/src/process-compose/client.ts](../../../../packages/services/src/process-compose/client.ts) - Unix-socket-only client, tokenFile auth, version >= 1.124.0, and fileNames check"
  - "[code://packages/services/src/process-compose/sidecar.ts](../../../../packages/services/src/process-compose/sidecar.ts) - sidecar accepted/applied revisions and drift classification"
  - "[code://packages/services/src/process-compose/index.ts](../../../../packages/services/src/process-compose/index.ts) - opt-in process-compose kind adapter"
  - "[code://packages/services/src/plugin.ts](../../../../packages/services/src/plugin.ts) - opt-in process-compose registration"
  - "[code://packages/services/README.md](../../../../packages/services/README.md) - process-compose VPS setup and security documentation"
  - "[code://packages/services/test/services-process-compose.test.ts](../../../../packages/services/test/services-process-compose.test.ts) - process-compose unit and Unix-socket integration tests"
---

`@ahpd/services` now includes an opt-in `process-compose` kind for Linux and macOS machines running apps under `process-compose` (`>= 1.124.0`).
It connects strictly over a Unix domain socket with optional `--token-file` authentication, writes only the managed YAML file (`0600`), and updates individual rows via `POST /process`.

## What was built

- [`code://packages/services/package.json`](../../../../packages/services/package.json) - adds `yaml@2.9.0`, the `process-compose` contract, and five file-only (`readOnly: true`) `processCompose` options (`file`, `baseFiles`, `socket`, `tokenFile`, `binary`).
- [`code://packages/services/src/process-compose/yaml.ts`](../../../../packages/services/src/process-compose/yaml.ts) - reads `baseFiles` and `file`, preserves comments, wraps secrets with `ahpd vault exec`, and maps YAML to camelCase `ProcessConfig` JSON with `replicaName`.
- [`code://packages/services/src/process-compose/client.ts`](../../../../packages/services/src/process-compose/client.ts) - Unix-socket-only `node:http` client (`X-PC-Token-Key` from `tokenFile`), refusing TCP URLs, enforcing `process-compose` `>= 1.124.0`, and checking `GET /project/state` `fileNames`.
- [`code://packages/services/src/process-compose/sidecar.ts`](../../../../packages/services/src/process-compose/sidecar.ts) - persists per-row accepted and applied revisions (`0600`) and classifies YAML drift.
- [`code://packages/services/src/process-compose/index.ts`](../../../../packages/services/src/process-compose/index.ts) - implements `editTakesEffect: "apply-and-restart"`, mode `0600` writes, `inherited` base rows, `allowedUsers` guard, per-row `POST /process` `apply`/`restart`, and guarded `project update` for brand-new rows.
- [`code://packages/services/src/plugin.ts`](../../../../packages/services/src/plugin.ts) and [`code://packages/services/README.md`](../../../../packages/services/README.md) - registers `process-compose` only when listed in `kinds` and documents VPS setup.

## Verified

- `pnpm build` and `./node_modules/.bin/tsc -p tsconfig.json --noEmit` pass with zero errors.
- `node scripts/boundary.mjs`, `node scripts/sdk-range.mjs`, and `node tools/i18n-check.mjs` pass.
- `packages/services/test` (5 files, 38 tests including real `process-compose v1.130.0` Unix-socket integration test), `packages/deploy/test` (4 files, 25 tests), and `packages/sdk/test/teardown-check.test.ts` (1 test) all pass.

## Departures from the plan

- None.

## Left for later

- Replicas, `/proc` memory polling, `ahpd cgroup exec`, missed-cron catch-up, `extensionPrefix`, and the postponed `kubernetes` kind - see [deferred.md](deferred.md).
