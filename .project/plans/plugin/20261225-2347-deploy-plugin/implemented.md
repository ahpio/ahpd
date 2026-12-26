---
title: Deploy plugin and service prefix validation - implemented
date: 2026-12-25
refs:
  - "[code://packages/services/src/core/policy.ts](../../../../packages/services/src/core/policy.ts)"
  - "[code://packages/services/src/core/tools.ts](../../../../packages/services/src/core/tools.ts)"
  - "[code://packages/sdk/src/lists/channel.ts](../../../../packages/sdk/src/lists/channel.ts)"
  - "[code://packages/deploy/src/plugin.ts](../../../../packages/deploy/src/plugin.ts)"
  - "[code://packages/deploy/src/pipeline.ts](../../../../packages/deploy/src/pipeline.ts)"
  - "[code://packages/deploy/src/strategies.ts](../../../../packages/deploy/src/strategies.ts)"
  - "[code://packages/deploy/src/runner.ts](../../../../packages/deploy/src/runner.ts)"
  - "[code://packages/deploy/src/untar.ts](../../../../packages/deploy/src/untar.ts)"
---

`@ahpd/services` now refuses path-escaping prefixes at load and exposes a `rootOnly` `tools` option.
`@ahpd/deploy` ships as an independent package with `deployments` and `releases` instance lists, `git` and HTTPS `artifact` strategies, rollback, and configurable tools.

## What was built

- [`code://packages/services/src/core/policy.ts`](../../../../packages/services/src/core/policy.ts) - `validateSafePrefix` rejecting empty strings, `/`, `\`, `..`, `.`, whitespace, and control chars.
- [`code://packages/services/src/core/tools.ts`](../../../../packages/services/src/core/tools.ts) - `rootOnly` `tools.read` (`on`, `optIn`, `off`) and `tools.write` (`optIn`, `off`) modes.
- [`code://packages/sdk/src/lists/channel.ts`](../../../../packages/sdk/src/lists/channel.ts) - per-reader `rows.read` and `rows.list` filtering in `changed` and `instanceMoved`.
- [`code://packages/deploy/src/plugin.ts`](../../../../packages/deploy/src/plugin.ts) - grants, `deployment` and `release` instance lists (`<service>/<id>`), dynamic service watcher, `<kind>/deploy`, and trigger events.
- [`code://packages/deploy/src/store.ts`](../../../../packages/deploy/src/store.ts) - mode-0600 `deployments.json` and `releases.json` persistence and startup `outcome unknown at <step>` recovery.
- [`code://packages/deploy/src/lock.ts`](../../../../packages/deploy/src/lock.ts) - exclusive `deploy.lock` refusing concurrent deploys with the active id.
- [`code://packages/deploy/src/runner.ts`](../../../../packages/deploy/src/runner.ts) - detached process-group step runner with `passEnv`-only env, `ahpd vault exec service:<name>`, and mode-0600 scrubbed `deploy.log`.
- [`code://packages/deploy/src/strategies.ts`](../../../../packages/deploy/src/strategies.ts) - `git` bare object-store worktree fetch and HTTPS-only `artifact` fetch with mandatory SHA-256.
- [`code://packages/deploy/src/untar.ts`](../../../../packages/deploy/src/untar.ts) - zero-dependency safe tar and `.tar.gz` extractor rejecting traversal, links, and special files.
- [`code://packages/deploy/src/pipeline.ts`](../../../../packages/deploy/src/pipeline.ts) - full deploy and rollback pipelines with conditional `expand-only` switch-back and prune retention.
- [`code://packages/deploy/src/tools.ts`](../../../../packages/deploy/src/tools.ts) - configurable `tools.read` and `tools.write` agent tools enforcing list grant plus `service:get`.

## Verified

- `pnpm build` compiled all 19 workspace packages with zero errors.
- `node scripts/boundary.mjs`, `node scripts/sdk-range.mjs --check`, and `node tools/i18n-check.mjs` passed.
- `packages/services/test` (23 tests), `packages/deploy/test` (9 tests), `packages/sdk/test` list suites (19 tests), and server plugin suites (`plugin-contracts`, `plugin-icons`, `plugin-compat`, `plugin-load`) all passed.

## Departures from the plan

- None; all seven Softov answers and the prefix validation follow-up were implemented as approved.

## Left for later

- Inline `deployed`/`deploying` live fields on `service://` rows and the `image` strategy - see [deferred.md](deferred.md).
