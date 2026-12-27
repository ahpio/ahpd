---
title: Read/write parity, replace: true, and local CLI tests for URL userinfo masking
status: done
depends:
  - task-01-mask-and-restore-url-userinfo.md
layer: "server tests"
refs:
  - "[code://packages/server/test/config-write-parity.test.ts](../../../../packages/server/test/config-write-parity.test.ts) - HTTP and WS read/write parity and replace: true tests"
---

## Objective

Verify URL userinfo masking, query-string and `args` visibility, write restoration, non-root `replace: true` unchanged handling, and unserved local CLI output across HTTP and WS.

## Files

- `UPDATE: packages/server/test/config-write-parity.test.ts` - add `pluginMarketplaces`, HTTP `mcpServers.<name>.url` plus `args`, and `issuer` URL userinfo assertions to read parity, `replace: true`, write-restore, schema-warning, and local CLI tests.

## Steps

1. Put credentialed URLs (with query strings) in `pluginMarketplaces`, HTTP `mcpServers`, and `issuer`, plus `args` on stdio `mcpServers`.
2. Assert HTTP `GET /config` and WS `rootFor` mask userinfo as `<set>@` while keeping query strings and `args` visible.
3. Assert unserved local CLI `ahpd config` still prints raw userinfo for `pluginMarketplaces`, `mcpServers.<name>.url`, and `issuer`.
4. Add a non-root `replace: true` test verifying echoed masked URLs count as unchanged and keep disk credentials.
5. Add write-restore tests verifying `<set>@` keeps credentials (including reordered `pluginMarketplaces`), new URLs replace them, and unmatched `<set>@` fails.
6. Assert `mcpServers` schema description warns never to put secrets in `args` and to use `env` or `{"$secret": "<name>"}`.

## Validation

- Run `./node_modules/.bin/vitest run packages/server/test/config-write-parity.test.ts packages/server/test/server-root-config.test.ts packages/server/test/plugin-config.test.ts` and confirm all tests pass.
- Run `./node_modules/.bin/tsc -p tsconfig.json --noEmit` and confirm zero errors.

## Resume

Completed on 2026-12-26 in `packages/server/test/config-write-parity.test.ts`.

