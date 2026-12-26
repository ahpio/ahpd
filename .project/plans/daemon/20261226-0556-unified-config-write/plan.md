---
title: Unified daemon configuration write path and key classification
domain: daemon
status: built
priority: high
created: 2026-12-26
revalidated: 2026-12-26
refs:
  - "[code://packages/server/src/rootconfig.ts](../../../../packages/server/src/rootconfig.ts) - current WS root config port, DAEMON_KEYS, LIVE set, and merge helpers"
  - "[code://packages/server/src/commands/config.ts](../../../../packages/server/src/commands/config.ts) - current CLI and HTTP config read, set, unset, and secret masking"
  - "[code://packages/server/src/commands/options.ts](../../../../packages/server/src/commands/options.ts) - configSchema, serverFields, mcpServerSchema, and checkConfig"
  - "[code://packages/server/src/commands/served.ts](../../../../packages/server/src/commands/served.ts) - ServedFacts interface wired into HTTP commands"
  - "[code://packages/server/src/commands/run.ts#L680-L755](../../../../packages/server/src/commands/run.ts#L680-L755) - ServedFacts construction and apiHandler wiring"
  - "[code://packages/server/src/commands/run.ts#L1715-L1730](../../../../packages/server/src/commands/run.ts#L1715-L1730) - daemonRootConfig wiring into createHost"
  - "[code://packages/server/src/commands/scopes.ts](../../../../packages/server/src/commands/scopes.ts) - HTTP grant checks, deploymentOnly message, and refusedCommand"
  - "[code://packages/server/src/commands/authorize.ts](../../../../packages/server/src/commands/authorize.ts) - HTTP ROOT principal and isRoot helper"
  - "[code://packages/server/src/readonly.ts](../../../../packages/server/src/readonly.ts) - existing readOnly and rootOnly schema helpers"
  - "[code://packages/sdk/src/types/host.ts#L1498-L1535](../../../../packages/sdk/src/types/host.ts#L1498-L1535) - RootConfigPort and RootConfigAnswer contracts"
  - "[code://packages/sdk/src/host/root.ts#L625-L660](../../../../packages/sdk/src/host/root.ts#L625-L660) - daemonKey and daemonHeld lookup in the SDK host"
  - "[code://packages/sdk/src/host/root.ts#L839-L945](../../../../packages/sdk/src/host/root.ts#L839-L945) - daemonValuesChanged and rootFor schema projection"
  - "[code://packages/sdk/src/host/actions.ts#L615-L755](../../../../packages/sdk/src/host/actions.ts#L615-L755) - WS root/configChanged routing and live daemon key application"
  - "[code://packages/sdk/src/host/gate.ts#L220-L430](../../../../packages/sdk/src/host/gate.ts#L220-L430) - config:change and config:permissions gate rules"
---

## Goal

Unify HTTP `POST /config/set`, `POST /config/unset`, and WebSocket `root/configChanged` onto one configuration writer and one key classification.
Every key in `configSchema` gets one class (`file-only`, `root-only`, or `config:change`) enforced identically on both remote routes.
Project `root-only` keys as `readOnly` for non-root callers in `rootFor` so `ahpw` Settings enforces the same boundary without a hardcoded key list.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `node` inspection of `configSchema.properties` - found 84 keys total, all present in `serverFields`, with secrets only in `connectionToken`, `mcpServers`, and `plugins`.
- `grep -rn "servedRegistry\|valuesMoved\|daemonValuesChanged\|markRestart\|config:change" packages/server/src/ packages/sdk/src/` - mapped how `run.ts` wires `daemonRootConfig` and `ServedFacts`.
- `grep -rn "rootOnly" packages/ docs/` - confirmed `rootOnly: true` already exists on plugin option schemas and is enforced in `readonly.ts`.

### Runtime path

```
HTTP POST /config/set or /unset (scopes: config:change) --\
WS root/configChanged (gate: config:change) ---------------+-> writeDaemonConfig(values, caller)
Local CLI ahpd config set/unset (remote: false) ----------/      -> classify key (fail closed to file-only)
                                                                 -> check caller (deployment token vs non-root)
                                                                 -> merge rules (mcpServers <set>, oldNameOf, plugins.<id>)
                                                                 -> checkConfig + atomic writeEntry
                                                                 -> apply live keys + markRestart / valuesMoved
```

### Gaps

- HTTP `declareConfigWrite` and WS `daemonRootConfig.write` edit `config.json` through separate code with different keys, grants, caller checks, and merge rules.
- HTTP `declareConfigWrite` checks only `config:write` and refuses only `plugins`, letting non-root callers change `users`, `connectionTokenFile`, `host`, and `mcpServers`.
- HTTP `declareConfigWrite` replaces `mcpServers` wholesale, skips live key application, never calls `valuesMoved()` or `markRestart()`, and returns early on absent `unset` before permission checks.
- WS `actions.ts` sends only `daemonKey(key)` keys (`DAEMON_KEYS`) to `port.write`, so pushing a non-`DAEMON_KEYS` daemon key stays in in-memory `rootConfig` and echoes back instead of refusing.
- `LIVE` in `rootconfig.ts` omits `steerReadBack` even though `actions.ts` applies it live, and `daemonValuesChanged()` does not apply live keys to `ctx`.
- `GET /config` masks `connectionToken` and `plugins` options but does not mask `mcpServers` env and headers.
- `rootFor` in `packages/sdk/src/host/root.ts` does not project `rootOnly: true` to `readOnly: true` for non-root connections.

## Answers

| What | Source | Task |
| --- | --- | --- |
| One shared writer enforces classification, caller check, merge rules, and `checkConfig` for HTTP and WS | Softov, 2026-12-26, chose "one shared write path" over patching HTTP separately | 01, 03 |
| One single-place classification covers every `configSchema` key in three classes (`file-only`, `root-only`, `config:change`) with runtime fail-closed to `file-only` | Softov, 2026-12-26, chose "single three-class table with fail-closed default" over separate HTTP door-key list | 01, 04 |
| `file-only` (nobody remote, root included) holds `connectionToken`, `connectionTokenFile`, and `withoutConnectionToken` (plus `plugins` kept by plugin commands) | Softov, 2026-12-26, chose "file-only for connection-token keys only" over making code or listener keys file-only | 01, 04 |
| `root-only` (deployment token over HTTP and WS, local CLI, file) holds `users`, code keys, listener keys, and guardrail/path keys (40 keys total) | Softov, 2026-12-26, chose "root-only for users, code, listener, and guardrail keys" over file-only | 01, 04 |
| Turning `users` off remotely shows the lockout note in the schema description ("Off: every person loses access at the next restart; only the deployment token connects"), returns `warnings[]` on HTTP, and logs on both routes | Softov, 2026-12-26, chose "schema description plus HTTP warnings[] plus log" over 1A and 1B | 01, 02, 03 |
| `config:change` class holds all 40 tuning and runtime keys, including `usage` | Softov, 2026-12-26, chose "config:change for D1, D2, and usage" over keeping usage file-only | 01, 04 |
| Shared writer uses `config:change` on both HTTP and WS; `permissions` keeps its `config:permissions` check | Softov, 2026-12-26, chose "`config:change` on both routes" over keeping `config:write` on HTTP | 03 |
| `GET /config` uses `config:settings` (covered by `config:read`) and shares the WS read view: secrets masked and `file-only` keys hidden; local unserved `ahpd config` still shows everything | Softov, 2026-12-26, chose "2B: shared read path with config:settings and file-only hidden" over 2A | 01, 03, 04 |
| `shellEnv` values are masked as `<set>` (keeping variable names) on both HTTP and WS for root and non-root; `<set>` on write preserves stored values, `null` removes variables, and local `ahpd config` shows raw values | Softov, 2026-12-26, chose "mask shellEnv values as <set> on both routes" over hiding the key from non-root and over leaving it as is | 01, 04 |
| `ahpw` Settings uses D1: `rootFor` marks `root-only` keys `readOnly: true` for non-root callers and hides `file-only` keys from everyone | Softov, 2026-12-26, chose "D1 schema projection in rootFor" over a key list in ahpw | 02 |
| WS refuses `file-only` and unauthorized `root-only` keys with the same error as HTTP instead of echoing them | Softov, 2026-12-26, chose "same refusal on WS and HTTP" over echoing non-schema keys | 02, 04 |
| HTTP applies live keys like WS, and `GET /config` masks `mcpServers` env and headers like WS | Softov, 2026-12-26, chose "full live-apply and masking parity" over leaving HTTP restart-only | 02, 03 |
| Exhaustive classification test fails on any unclassified key; parity test runs every key on both routes as root and non-root | Softov, 2026-12-26, chose "exhaustive classification and HTTP/WS parity tests" over spot checks | 04 |

## Proposed architecture

- **Data flow** - `CONFIG_KEY_CLASS` in `packages/server/src/rootconfig.ts` classifies all 84 `configSchema.properties` keys in one map.
  The map holds 3 `file-only` keys, 1 `plugins` key (refused with the plugin-commands hint), 40 `root-only` keys, and 40 `config:change` keys.
- **Event flow** - `daemonRootConfig` builds one shared port in `run.ts` used by both `createHost` and `ServedFacts`.
  HTTP `POST /config/set` and `POST /config/unset` call `write` with the HTTP caller, then call `valuesMoved()` or `markRestart()`.
  Local CLI `ahpd config set/unset` calls the same writer with `remote: false` so local file owners can still edit `file-only` and `root-only` keys.
- **State flow** - `RootConfigPort` gains `owns?(key: string): boolean` returning `true` for every `configSchema.properties` key and `plugins.<id>`.
  WS `actions.ts` then routes `file-only` keys and bare `plugins` to `port.write` instead of echoing them.
  `daemonRootConfig.schema()` exposes all 80 non-`file-only` daemon keys (marking `root-only` keys `rootOnly: true`) plus `plugins.<id>`.
  In `rootFor`, `packages/sdk/src/host/root.ts` converts `rootOnly: true` into `readOnly: true` for non-root connections and strips `rootOnly`.
  Live key application on `HostContext` moves into one helper called by both WS `actions.ts` and `daemonValuesChanged()`.
- **Layer responsibilities** - `packages/sdk`: `RootConfigPort.owns?`, `RootConfigAnswer.warnings?`, `actions.ts` routing, shared live-key application in `root.ts`/`actions.ts`, and `rootFor` schema projection. `packages/server`: `CONFIG_KEY_CLASS`, `configKeyClass`, unified writer in `rootconfig.ts`, `ServedFacts` wiring in `run.ts`, HTTP/CLI `commands/config.ts`, `GET /config` `mcpServers` masking, docs, and parity tests.
- **Source-of-truth files** - [`code://packages/server/src/rootconfig.ts`](../../../../packages/server/src/rootconfig.ts), [`code://packages/server/src/commands/config.ts`](../../../../packages/server/src/commands/config.ts), [`code://packages/sdk/src/host/root.ts`](../../../../packages/sdk/src/host/root.ts), and [`code://packages/sdk/src/host/actions.ts`](../../../../packages/sdk/src/host/actions.ts).

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - Key classification table and shared writer](task-01-classification-and-shared-writer.md) | done | - |
| [02 - SDK owns hook, live apply, and rootFor projection](task-02-sdk-owns-live-apply-and-rootfor.md) | done | 01 |
| [03 - Wire HTTP, WS, and GET /config masking](task-03-wire-http-ws-and-get-config.md) | done | 02 |
| [04 - Classification, Difference 1, and HTTP/WS parity tests](task-04-parity-and-classification-tests.md) | done | 03 |

## Risks and tradeoffs

- **Non-root `replace: true` snapshots over WS** - A client such as VS Code can push a full `replace: true` snapshot echoing unchanged `readOnly` daemon keys back.
  On `action.replace === true`, `actions.ts` compares pushed values against what that caller was shown (the masked root state values, including `<set>` in `mcpServers`).
  Any changed `root-only` key and any `file-only` key still go to `port.write` and are refused.
  Single-key merge pushes (`replace` unset) always forward every key to `port.write` for strict parity with HTTP.
- **Warning transport on WS** - AHP `root/configChanged` has no structured warnings field on success.
  The `users` schema description warns before the change, HTTP returns `warnings[]`, and both routes log the warning.
- **Existing tests expecting `DAEMON_KEYS` subset** - Some existing tests in `server-root-config.test.ts` may assert the exact old 31-key list in `root.schema().properties`.
  Task 04 updates those expectations to the 80 non-`file-only` keys while adding the exhaustive classification and parity suite.

## Resume state

- **Done so far:** All four tasks built and verified; see [implemented.md](implemented.md).
- **Next action:** Open PR and verify CI is green.
- **Watch out for:** Confirm Difference 1 with a test before stating it as fact in `implemented.md`.
  Compare `replace: true` unchanged keys against what the caller was shown (masked `<set>` values), not the raw file.

## Final verification checklist

- [x] Every key in `configSchema.properties` (84 keys) is classified in one map in `rootconfig.ts`, with runtime fail-closed to `file-only`.
- [x] Exhaustive classification test fails on any unclassified key or stale key.
- [x] Difference 1 is verified by test: WS refuses `file-only` keys and bare `plugins` without echoing or storing them.
- [x] Parity test checks every key in `configSchema.properties` on HTTP and WS for root and non-root callers.
- [x] `rootFor` projects `rootOnly: true` as `readOnly: true` for non-root callers, writable for root, and hides `file-only` keys.
- [x] HTTP applies all `LIVE` keys (including `steerReadBack`), syncs root state via `valuesMoved()`, sets `markRestart()` when needed, and preserves `<set>` credentials on `mcpServers`.
- [x] `GET /config` uses `config:settings`, hides `file-only` keys, masks `mcpServers` and `plugins` secrets, and matches WS reads across all keys for root and non-root.
- [x] Non-root WS `replace: true` echoing masked `mcpServers` (`<set>`) counts as unchanged and succeeds.
- [x] Turning `users` off remotely warns in schema description, HTTP `warnings[]`, and daemon logs on both routes.
- [x] `pnpm build`, full test suite, boundary/i18n/sdk-range checks, and CI pass.
