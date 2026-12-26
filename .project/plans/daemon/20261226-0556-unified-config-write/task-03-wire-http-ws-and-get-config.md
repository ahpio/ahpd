---
title: Wire HTTP config commands, WS port, and GET /config masking
status: done
depends:
  - task-02-sdk-owns-live-apply-and-rootfor.md
layer: "server and docs"
refs:
  - "[code://packages/server/src/commands/served.ts](../../../../packages/server/src/commands/served.ts) - ServedFacts interface"
  - "[code://packages/server/src/commands/run.ts#L680-L755](../../../../packages/server/src/commands/run.ts#L680-L755) - ServedFacts construction"
  - "[code://packages/server/src/commands/run.ts#L1715-L1730](../../../../packages/server/src/commands/run.ts#L1715-L1730) - daemonRootConfig creation"
  - "[code://packages/server/src/commands/config.ts](../../../../packages/server/src/commands/config.ts) - declareConfig and declareConfigWrite"
  - "[code://docs/server/REMOTE.md](../../../../docs/server/REMOTE.md) - HTTP config access documentation"
  - "[code://docs/server/CONFIGURATION.md](../../../../docs/server/CONFIGURATION.md) - daemon config documentation"
---

## Objective

Wire HTTP `POST /config/set` and `POST /config/unset` and local CLI `ahpd config set`/`unset` onto the shared writer, apply live keys on HTTP, and mask `mcpServers` in `GET /config`.

## Files

- `UPDATE: packages/server/src/commands/served.ts:55-130` - add `rootConfig` writer and `markRestart?()` to `ServedFacts`.
- `UPDATE: packages/server/src/commands/run.ts:680-755` - construct one shared `daemonRootConfig` instance and pass it with `markRestart` into `ServedFacts` and `createHost`.
- `UPDATE: packages/server/src/commands/config.ts:150-268` - mask `mcpServers` in `withoutSecrets`, switch write command scopes to `config:change`, delegate writes to the shared writer, map `ConfigWriteError` to 403/400, call `valuesMoved()`/`markRestart()`, and return warnings.
- `UPDATE: docs/server/REMOTE.md` - document the three config key classes and `config:change` grant on `/config/set` and `/config/unset`.
- `UPDATE: docs/server/CONFIGURATION.md` - document `file-only`, `root-only`, and `config:change` config classes and `usage` remote writability.

## Steps

1. Add `rootConfig?: RootConfigPort` and `markRestart?(): void` to `ServedFacts` in `packages/server/src/commands/served.ts`.
2. Build `daemonRootConfig` once in `packages/server/src/commands/run.ts` and hand it to both `facts` and `createHost`.
3. Update `declareConfig` (`GET /config`) to use `scopes: ['config:settings']` and the shared served-read view (hiding `file-only`, masking `mcpServers` and `plugins`).
4. Change `scopes` on `daemon.config.set` and `daemon.config.unset` from `['config:write']` to `['config:change']`.
5. Replace the ad-hoc file write in `declareConfigWrite` with a call to `served.rootConfig.write` (remote HTTP) or `writeDaemonConfig` with `remote: false` (local CLI).
6. Map `ConfigWriteError` with `kind === 'forbidden'` to `refusedCommand` (HTTP 403) and `kind === 'invalid'` to `stop` (HTTP 400).
7. After HTTP write success, call `served.valuesMoved?.()`, call `served.markRestart?.()` when `restartNeeded` is true, and return any `warnings`.
8. Update `docs/server/REMOTE.md` and `docs/server/CONFIGURATION.md` for the unified read/write paths, `config:settings`/`config:change` grants, and three key classes.

## Validation

- Run `./node_modules/.bin/vitest run packages/server/test/api.test.ts packages/server/test/server-root-config.test.ts` and confirm all tests pass.
- Run `node scripts/boundary.mjs && node scripts/sdk-range.mjs && node tools/i18n-check.mjs` and confirm zero errors.

## Resume

Completed on 2026-12-26 in `packages/server/src/commands/served.ts`, `packages/server/src/commands/run.ts`, `packages/server/src/commands/config.ts`, `packages/server/src/commands/options.ts`, `docs/server/REMOTE.md`, and `docs/server/CONFIGURE.md`.

