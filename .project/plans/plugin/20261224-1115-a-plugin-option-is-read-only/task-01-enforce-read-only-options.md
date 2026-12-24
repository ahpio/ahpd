---
title: Enforce read-only plugin options across all write paths
status: done
depends: []
layer: "server"
refs:
  - "[code://packages/server/src/plugins.ts#L1349-L1375](../../../../packages/server/src/plugins.ts#L1349-L1375) - `optionsSchemaOf` and `schemaOf`"
  - "[code://packages/server/src/commands/plugin.ts#L521-L625](../../../../packages/server/src/commands/plugin.ts#L521-L625) - `configure` handler for CLI and HTTP"
  - "[code://packages/server/src/pluginschannel.ts#L755-L820](../../../../packages/server/src/pluginschannel.ts#L755-L820) - `optionsMethod` for `x-ahpd/plugins/options`"
  - "[code://packages/server/src/rootconfig.ts#L294-L456](../../../../packages/server/src/rootconfig.ts#L294-L456) - `pluginKey` and `write` for `plugins.<name>`"
---

## Objective

Share one generic JSON Schema `readOnly` helper module in `packages/server/src/readonly.ts` and enforce it in `plugin config set|unset`, `x-ahpd/plugins/options`, and `root/configChanged`.

## Files

- `CREATE: packages/server/src/readonly.ts` - generic JSON Schema helpers (`isReadOnlySchema`, `readOnlyChangeIn`, `readOnlyPathForKey`, `preserveReadOnly`) returning offending paths.
- `UPDATE: packages/server/src/plugins.ts:1345-1365` - add `optionsSchemaOfSync` beside `optionsSchemaOf`.
- `UPDATE: packages/server/src/commands/plugin.ts:521-625` - read manifest schema on set and unset, refuse `readOnly` on CLI and HTTP, and fail closed over HTTP when unreadable.
- `UPDATE: packages/server/src/pluginschannel.ts:755-820` - fail closed on unreadable manifest and refuse `readOnly` options with `REFUSED` on set and unset.
- `UPDATE: packages/server/src/rootconfig.ts:294-456` - resolve manifest schema fallback, preserve omitted `readOnly` options under `replaced` mode, and refuse any change to `readOnly` options.

## Steps

1. Add `isReadOnlySchema`, `readOnlyChangeIn`, `readOnlyPathForKey`, and `preserveReadOnly` in `packages/server/src/readonly.ts`, plus `optionsSchemaOfSync` in `packages/server/src/plugins.ts`.
2. Update `configure` in `packages/server/src/commands/plugin.ts` to read the manifest schema on `set` and `unset` even when disabled.
3. Refuse writes to `readOnly` options on CLI and HTTP in `packages/server/src/commands/plugin.ts`, and fail closed on unreadable HTTP manifests.
4. Update `optionsMethod` in `packages/server/src/pluginschannel.ts` to fail closed on unreadable manifests and refuse `readOnly` options.
5. Update `daemonRootConfig` in `packages/server/src/rootconfig.ts` to check `optionsSchemaLoaded` or `optionsSchemaOfSync`, preserve omitted `readOnly` keys in `replaced` mode, and refuse `readOnly` mutations.
6. Update `pluginKey` in `packages/server/src/rootconfig.ts` so `schema()` exposes manifest `readOnly` properties for disabled plugins while keeping `values()` masked.

## Validation

- Run `npm test -- packages/server/test/plugin-config.test.ts packages/server/test/plugins-channel.test.ts packages/server/test/server-root-config.test.ts` and confirm all existing tests pass.

## Resume

Completed 2026-12-24. Added generic JSON Schema helpers in `packages/server/src/readonly.ts`, `optionsSchemaOfSync` in `packages/server/src/plugins.ts`, and wired enforcement across `commands/plugin.ts`, `pluginschannel.ts`, and `rootconfig.ts`.
