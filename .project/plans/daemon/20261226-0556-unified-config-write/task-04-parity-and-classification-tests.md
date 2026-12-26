---
title: Exhaustive classification, Difference 1, and HTTP/WS parity tests
status: done
depends:
  - task-03-wire-http-ws-and-get-config.md
layer: "server and sdk tests"
refs:
  - "[code://packages/server/test/server-root-config.test.ts](../../../../packages/server/test/server-root-config.test.ts) - existing root config port and WS tests"
  - "[code://packages/server/test/api.test.ts](../../../../packages/server/test/api.test.ts) - existing HTTP API tests"
---

## Objective

Prove with automated tests that every `configSchema` key is classified and that HTTP and WS agree on every key.
Verify `rootFor` projection, HTTP live-key application, `GET /config` masking, and the `users` lockout warning.

## Files

- `CREATE: packages/server/test/config-write-parity.test.ts` - exhaustive classification check, Difference 1 WS refusal test, full 84-key HTTP vs WS parity matrix, live-key HTTP apply test, `GET /config` masking test, `users` remote-off warning test, and `rootFor` D1 projection tests.
- `UPDATE: packages/server/test/server-root-config.test.ts` - align existing schema-key assertions with the expanded 80 non-`file-only` daemon keys.

## Steps

1. Add a classification test verifying every key in `configSchema.properties` is in `CONFIG_KEY_CLASS`, no stale keys exist, and `configKeyClass('unknownKey')` returns `'file-only'`.
2. Add a Difference 1 test verifying WS `root/configChanged` refuses `file-only` keys and `plugins` without modifying files or `rootConfigStore`.
3. Add read and write parity tests running all 84 `configSchema.properties` keys through HTTP and WS for root and non-root.
4. Add `rootFor` tests confirming non-root sees `root-only` keys as `readOnly: true`, root sees them writable, and `file-only` stays hidden.
5. Add a test confirming non-root WS `replace: true` echoing masked `mcpServers` (`<set>`) succeeds as unchanged.
6. Add HTTP live-key tests confirming `LIVE` writes update `host` live without restart while non-live writes mark restart.
7. Add `GET /config` tests confirming `config:settings` access, hidden `file-only` keys, masked `mcpServers`, and local CLI full output.
8. Add tests confirming remote root unset of `users` emits the lockout warning while non-root receives a refusal.
9. Verify local CLI `ahpd config set` and `unset` still allow `file-only` and `root-only` keys while still refusing `plugins`.

## Validation

- Run `./node_modules/.bin/vitest run packages/server/test/config-write-parity.test.ts packages/server/test/server-root-config.test.ts packages/server/test/api.test.ts` and confirm all tests pass.
- Run the full repository build and test suite and confirm zero failures.

## Resume

Completed on 2026-12-26 in `packages/server/test/config-write-parity.test.ts` and updated assertions in `server-root-config.test.ts`, `server-http.test.ts`, `server-commands.test.ts`, and `plugin-config.test.ts`.

