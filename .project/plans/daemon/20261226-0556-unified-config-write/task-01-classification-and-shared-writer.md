---
title: Key classification table and shared configuration writer
status: done
depends: []
layer: "server"
refs:
  - "[code://packages/server/src/rootconfig.ts](../../../../packages/server/src/rootconfig.ts) - current WS root config port and merge helpers"
  - "[code://packages/server/src/commands/options.ts](../../../../packages/server/src/commands/options.ts) - configSchema, serverFields, and checkConfig"
  - "[code://packages/server/src/commands/scopes.ts](../../../../packages/server/src/commands/scopes.ts) - deploymentOnly refusal wording"
---

## Objective

Define the single three-class key table for all 84 `configSchema` keys and build the shared writer in `rootconfig.ts`.
Both HTTP and WS will route every configuration write through this one function.

## Files

- `UPDATE: packages/server/src/rootconfig.ts:1-528` - add `ConfigKeyClass`, `CONFIG_KEY_CLASS`, `configKeyClass`, `ConfigWriteError`, `writeDaemonConfig`, `owns`, `rootOnly` schema marks, `steerReadBack` in `LIVE`, and remote `users`-off warning.

## Steps

1. Export `ConfigKeyClass` (`'file-only' | 'root-only' | 'config:change'`) and `CONFIG_KEY_CLASS` covering all 84 `ConfigKey` entries in `rootconfig.ts`.
2. Export `configKeyClass(key)` returning `CONFIG_KEY_CLASS[key]` when present and `'file-only'` otherwise.
3. Export `ConfigWriteError` carrying `kind: 'forbidden' | 'invalid'` so HTTP maps forbidden to 403 and invalid to 400.
4. Add `steerReadBack` to `LIVE` and replace `DAEMON_KEYS` with all non-`file-only` keys derived from `CONFIG_KEY_CLASS`.
5. Keep `rootOnly` in `conforming`, mark every `root-only` property `rootOnly: true`, and append the lockout note to `users` description.
6. Add `owns(key)` on `daemonRootConfig` returning true for every `configSchema.properties` key and every `plugins.<id>` key.
7. Extract `writeDaemonConfig` inside `oneAtATime` with classification, caller checks, `mcpServers` merge, `oldNameOf` cleanup, `checkConfig`, and atomic `writeEntry`.
8. Export a shared served-read helper masking `mcpServers` and `plugins` secrets while omitting `file-only` keys.
9. Emit the remote people-off lockout warning in `warnings` whenever a remote write removes a previously set `users` key.

## Validation

- Run `./node_modules/.bin/vitest run packages/server/test/server-root-config.test.ts` and confirm all unit tests pass.
- Run `./node_modules/.bin/tsc --noEmit -p packages/server/tsconfig.json` and confirm zero type errors.

## Resume

Completed on 2026-12-26 in `packages/server/src/rootconfig.ts`.

