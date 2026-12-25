---
title: Enforce root-only option marker on all write surfaces
status: done
depends:
  - task-01-schema-walker-and-sdk-caller.md
layer: "server"
refs:
  - "[code://packages/server/src/pluginschannel.ts#L755-L830](../../../../packages/server/src/pluginschannel.ts#L755-L830) - x-ahpd/plugins/options handler"
  - "[code://packages/server/src/commands/plugin.ts#L540-L625](../../../../packages/server/src/commands/plugin.ts#L540-L625) - HTTP and CLI plugin config handlers"
  - "[code://packages/server/src/rootconfig.ts#L420-L500](../../../../packages/server/src/rootconfig.ts#L420-L500) - root/configChanged plugin options write handler"
  - "[code://packages/server/src/commands/scopes.ts#L40-L67](../../../../packages/server/src/commands/scopes.ts#L40-L67) - deploymentOnly refusal helper"
---

## Objective

Enforce the root-only schema marker on `x-ahpd/plugins/options`, HTTP `plugin config set`/`unset`, and `root/configChanged`, allowing root and local CLI while refusing non-root callers cleanly.

## Files

- `UPDATE: packages/server/src/pluginschannel.ts:755-820` - check the caller and root-only marker on `x-ahpd/plugins/options`, refusing non-root callers with `REFUSED` (`-32009`).
- `UPDATE: packages/server/src/commands/plugin.ts:540-620` - check `isRoot(actor)` on served `plugin config set`/`unset`, refusing non-root callers with 403 while allowing root and local CLI.
- `UPDATE: packages/server/src/rootconfig.ts:420-500` - check `caller` on `write(values, caller)`, preserving omitted root-only options under `replaced` mode for non-root callers and refusing any root-only change.
- `UPDATE: packages/services/package.json` - mark `plainEnv`, `systemd.prefix`, `systemd.unitDir`, and `changeLog` with the root-only marker if Option 5A is chosen.

## Steps

1. Update `optionsMethod.handle` in `packages/server/src/pluginschannel.ts` to accept `reader` and `owner` and refuse root-only changes from non-root callers.
2. Update `plugin config set`/`unset` in `packages/server/src/commands/plugin.ts` to refuse root-only changes for served non-root callers while permitting root and CLI.
3. Update `rootconfig.ts` `write(values, caller)` to preserve omitted root-only options under `replaced` mode and refuse root-only edits for non-root callers.
4. Mark the `@ahpd/services` options in `packages/services/package.json` when Option 5A applies.

## Validation

- Run `vitest run packages/server/test/readonly.test.ts packages/server/test/plugin-config.test.ts packages/server/test/server-root-config.test.ts`.
- Run `tsc -p packages/server`.

## Resume

Done.
Enforced `rootOnly: true` across `x-ahpd/plugins/options`, HTTP `plugin config set`/`unset`, and `root/configChanged`, and marked `plainEnv`, `systemd.prefix`, `systemd.unitDir`, and `changeLog` in `@ahpd/services`.
