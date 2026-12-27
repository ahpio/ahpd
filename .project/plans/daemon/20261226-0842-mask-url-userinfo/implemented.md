---
title: Mask URL userinfo in served config reads and preserve it on write - implemented
date: 2026-12-26
refs:
  - "[code://packages/server/src/commands/config.ts](../../../../packages/server/src/commands/config.ts)"
  - "[code://packages/server/src/rootconfig.ts](../../../../packages/server/src/rootconfig.ts)"
  - "[code://packages/server/src/commands/options.ts](../../../../packages/server/src/commands/options.ts)"
  - "[code://packages/server/test/config-write-parity.test.ts](../../../../packages/server/test/config-write-parity.test.ts)"
---

Served config reads over HTTP `GET /config` and WebSocket root state now mask URL userinfo as `<set>@` for `pluginMarketplaces`, `mcpServers.<name>.url`, and `issuer` (root included).
Query strings and `mcpServers.<name>.args` stay visible, while writes carrying `<set>@` restore stored credentials on exact or unique same-origin matches and refuse cross-origin or ambiguous inputs.
Unserved local `ahpd config` still prints raw URLs.

## What was built

- [`code://packages/server/src/commands/config.ts`](../../../../packages/server/src/commands/config.ts) - tightened `USERINFO` to terminate at `/`, `?`, `#`, `@`, or whitespace so `@` in queries or fragments never matches.
- [`code://packages/server/src/rootconfig.ts`](../../../../packages/server/src/rootconfig.ts) - masked URL userinfo in `servedKeyValue` via `withoutUserinfoIn` and added `restoreMaskedUrl` plus `restoreMcpServerUrls` in `writeDaemonConfig`.
- [`code://packages/server/src/commands/options.ts`](../../../../packages/server/src/commands/options.ts) - added `Never put a secret in args; use env or {"$secret": "<name>"}.` to `mcpServersField.description`.
- [`code://packages/server/test/config-write-parity.test.ts`](../../../../packages/server/test/config-write-parity.test.ts) - added URL userinfo coverage to read parity, `replace: true`, write-restore, query `@` safety, schema note, and local CLI tests.

## Verified

- `packages/server/test/config-write-parity.test.ts` (13 tests), `packages/server/test/server-root-config.test.ts` (61 tests), and `packages/server/test/plugin-config.test.ts` (40 tests) passed.
- `./node_modules/.bin/tsc -p tsconfig.json --noEmit`, `node scripts/boundary.mjs`, `node scripts/sdk-range.mjs`, and `node tools/i18n-check.mjs` passed.

## Departures from the plan

- None.

## Left for later

- The people directory switch lands next in `plans/daemon/20261226-0443-people-directory-switch/plan.md`.
