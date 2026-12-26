---
title: Unified daemon configuration write path and key classification - implemented
date: 2026-12-26
refs:
  - "[code://packages/server/src/rootconfig.ts](../../../../packages/server/src/rootconfig.ts)"
  - "[code://packages/server/src/commands/config.ts](../../../../packages/server/src/commands/config.ts)"
  - "[code://packages/server/src/commands/served.ts](../../../../packages/server/src/commands/served.ts)"
  - "[code://packages/server/src/commands/run.ts](../../../../packages/server/src/commands/run.ts)"
  - "[code://packages/sdk/src/types/host.ts](../../../../packages/sdk/src/types/host.ts)"
  - "[code://packages/sdk/src/host/root.ts](../../../../packages/sdk/src/host/root.ts)"
  - "[code://packages/sdk/src/host/actions.ts](../../../../packages/sdk/src/host/actions.ts)"
  - "[code://packages/server/test/config-write-parity.test.ts](../../../../packages/server/test/config-write-parity.test.ts)"
---

HTTP `GET /config`, `POST /config/set`, `POST /config/unset`, and WebSocket `root/configChanged` now share one key classification, one served read view, and one writer.
Every key in `configSchema.properties` belongs to `file-only`, `root-only`, or `config:change`, with unclassified keys failing closed to `file-only`.
Non-root clients see `root-only` keys and `rootOnly` plugin options as `readOnly: true` through `rootFor`, while `file-only` keys are hidden from all remote readers.

## What was built

- [`code://packages/server/src/rootconfig.ts`](../../../../packages/server/src/rootconfig.ts) - `CONFIG_KEY_CLASS` (84 keys), fail-closed `configKeyClass`, `servedDaemonValues` (masking `mcpServers` and `shellEnv`), `ConfigWriteError`, `writeDaemonConfig`, `owns`, `LIVE_DAEMON_KEYS`, and `PEOPLE_OFF_NOTE`.
- [`code://packages/sdk/src/types/host.ts`](../../../../packages/sdk/src/types/host.ts) - optional `owns?(key)` on `RootConfigPort` and `warnings?: string[]` on `RootConfigAnswer`.
- [`code://packages/sdk/src/host/root.ts`](../../../../packages/sdk/src/host/root.ts) - `daemonKey` checks `owns`, `applyLiveDaemonValues` runs on WS and HTTP, and `rootFor` projects `rootOnly` to `readOnly` for non-root.
- [`code://packages/sdk/src/host/actions.ts`](../../../../packages/sdk/src/host/actions.ts) - routes owned keys to `port.write`, logs `warnings`, compares `replace: true` against shown values, and calls `applyLiveDaemonValues`.
- [`code://packages/server/src/commands/config.ts`](../../../../packages/server/src/commands/config.ts) - `GET /config` uses `config:settings` and `servedDaemonValues`, and write commands use `config:change` via the shared writer with 403/400 mapping.
- [`code://packages/server/src/commands/served.ts`](../../../../packages/server/src/commands/served.ts) and [`code://packages/server/src/commands/run.ts`](../../../../packages/server/src/commands/run.ts) - share one `daemonRootConfig` instance, `markRestart`, and `warn` callback across WS and HTTP.
- [`code://packages/server/test/config-write-parity.test.ts`](../../../../packages/server/test/config-write-parity.test.ts) - 84-key classification, Difference 1 refusal, HTTP/WS read and write parity, `rootFor`, `replace: true` masked `mcpServers`, live HTTP, and warnings.

## Verified

- Empirical probe on unmodified `main` confirmed Difference 1: pushing `connectionTokenFile` over WS left `config.json` untouched and echoed an accepted `root/configChanged` action back to the client.
- `packages/server/test/config-write-parity.test.ts` (12 tests), `packages/server/test/server-root-config.test.ts` (61 tests), `packages/server/test/server-commands.test.ts` (50 tests), `packages/server/test/plugin-config.test.ts` (40 tests), `packages/sdk/test/root-config.test.ts` (40 tests), and `packages/server/test/server-http.test.ts` all passed.
- `node scripts/boundary.mjs`, `node scripts/sdk-range.mjs`, `node tools/i18n-check.mjs`, and `pnpm build` passed.

## Departures from the plan

- None.
  Added `docs/server/CONFIGURE.md` instead of the nonexistent `docs/server/CONFIGURATION.md` and removed the stale file-only sentence from `usage` in `packages/server/src/commands/options.ts`.

## Left for later

- Adding `people` as a `root-only` key with the same remote-off lockout warning lands next in `plans/daemon/20261226-0443-people-directory-switch/plan.md`.
