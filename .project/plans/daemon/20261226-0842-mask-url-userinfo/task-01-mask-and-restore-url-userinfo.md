---
title: Mask URL userinfo on served reads, restore on write, and update mcpServers description
status: done
depends: []
layer: "server"
refs:
  - "[code://packages/server/src/commands/config.ts#L30-L45](../../../../packages/server/src/commands/config.ts#L30-L45) - USERINFO regex and withoutUserinfoIn helper"
  - "[code://packages/server/src/rootconfig.ts#L200-L245](../../../../packages/server/src/rootconfig.ts#L200-L245) - servedKeyValue and servedDaemonValues"
  - "[code://packages/server/src/rootconfig.ts#L500-L565](../../../../packages/server/src/rootconfig.ts#L500-L565) - writeDaemonConfig merge logic"
  - "[code://packages/server/src/commands/options.ts#L669-L674](../../../../packages/server/src/commands/options.ts#L669-L674) - mcpServersField schema description"
---

## Objective

Mask URL userinfo in `pluginMarketplaces`, `mcpServers.<name>.url`, and `issuer` on served reads, restore stored userinfo on `<set>@` writes, and warn against secrets in `mcpServers.<name>.args`.

## Files

- `UPDATE: packages/server/src/commands/config.ts:24-40` - tighten `USERINFO` to stop at `?` and `#` alongside `/` and whitespace.
- `UPDATE: packages/server/src/rootconfig.ts:195-245` - mask URL userinfo in `servedKeyValue` for `pluginMarketplaces`, `mcpServers.<name>.url`, and `issuer` using `withoutUserinfoIn`.
- `UPDATE: packages/server/src/rootconfig.ts:500-565` - restore stored URL userinfo on `<set>@` writes for `issuer`, `mcpServers.<name>.url`, and `pluginMarketplaces`, refusing unmatched or cross-origin `<set>@`.
- `UPDATE: packages/server/src/commands/options.ts:669-674` - add the one-sentence warning about never putting secrets in `args` to `mcpServersField.description`.

## Steps

1. Update `USERINFO` in `packages/server/src/commands/config.ts` to `/([a-zA-Z][\w+.-]*:\/\/)[^/?#@\s]+@/gu`.
2. Update `servedKeyValue` in `packages/server/src/rootconfig.ts` to mask `issuer`, every string in `pluginMarketplaces`, and every `mcpServers.<name>.url` via `withoutUserinfoIn`.
3. Add a URL userinfo restoration helper in `packages/server/src/rootconfig.ts` and call it in `writeDaemonConfig` for `issuer`, `mcpServers`, and `pluginMarketplaces`.
4. Refuse unmatched or cross-origin `<set>@` URLs with `ConfigWriteError` so literal `<set>@` never writes to disk.
5. Append `Never put a secret in args; use env or {"$secret": "<name>"}.` to `mcpServersField.description` in `packages/server/src/commands/options.ts`.

## Validation

- Run `./node_modules/.bin/tsc -p packages/server/tsconfig.json` and confirm zero type errors.
- Run `./node_modules/.bin/vitest run packages/server/test/server-root-config.test.ts` and confirm all tests pass.

## Resume

Completed on 2026-12-26 in `packages/server/src/commands/config.ts`, `packages/server/src/rootconfig.ts`, and `packages/server/src/commands/options.ts`.

