---
title: Server binding wiring, brief update, and tests
status: done
depends:
  - task-01-sdk-row-secrets-and-hooks.md
layer: "server, tests, and briefs"
refs:
  - "[code://packages/server/src/plugins.ts](../../../../packages/server/src/plugins.ts) - `LoadOneOptions`, `LoadOptions`, and `pluginHost` call"
  - "[code://packages/server/src/commands/run.ts](../../../../packages/server/src/commands/run.ts) - `holding` load options"
  - "[code://.project/briefs/the-host-keeps-a-machines-services.md](../../../../.project/briefs/the-host-keeps-a-machines-services.md) - services record table"
---

## Objective

The daemon wires `fileVaultBindings.allows` into `PluginHost.vaultBindingAllows`, the services brief reflects `env` plus `plainEnv` and services' own limits, and tests cover every row-secret and binding path.

## Files

- `UPDATE: packages/server/src/plugins.ts:1105-1135` - add optional `vaultBindingAllows` to `LoadOneOptions` and `LoadOptions` and forward it in `loadOne` and `pluginSet`.
- `UPDATE: packages/server/src/commands/run.ts:1985-2020` - pass `vaultBindingAllows` backed by `fileVaultBindings({ file: vaultBindingsPath() }).allows` in `holding`.
- `UPDATE: .project/briefs/the-host-keeps-a-machines-services.md:150-185` - update the `env` row for `env` plus `plainEnv` and note services' own `fromEnv` and instance-owner limits.
- `CREATE: packages/sdk/test/list-secrets.test.ts` - test static and dynamic secret paths, `rowKey`, `mayReference`, `fromEnv`, instance ownership, partial operations, update rollback restoring old values, `remove` cleanup, and own-list `vaultBindingAllows`.
- `UPDATE: packages/sdk/test/plugin-validate.test.ts` - test `checkListKind` validation of `secretPaths`, `mayReference`, and `rowKey`.
- `UPDATE: packages/server/test/vault-command.test.ts` - test daemon-wired `host.vaultBindingAllows` reading explicit `vault.bindings.json` entries for own lists only.

## Steps

1. Add `vaultBindingAllows` to `LoadOneOptions` and `LoadOptions` in `packages/server/src/plugins.ts` and pass it into `pluginHost`.
2. Wire `vaultBindingAllows` to `fileVaultBindings({ file: vaultBindingsPath() }).allows` in `packages/server/src/commands/run.ts`.
3. Update `.project/briefs/the-host-keeps-a-machines-services.md` for `env` plus `plainEnv` and services' own `fromEnv` and instance-owner limits.
4. Add unit and integration tests in `packages/sdk/test/list-secrets.test.ts`, `packages/sdk/test/plugin-validate.test.ts`, and `packages/server/test/vault-command.test.ts`.
5. Update plan status and write `implemented.md` once all checks pass.

## Validation

- Run `npx vitest run packages/sdk/test/list-secrets.test.ts packages/sdk/test/owners-nested-secrets.test.ts packages/sdk/test/plugin-validate.test.ts packages/sdk/test/list-channel.test.ts packages/server/test/vault-command.test.ts`.
- Run `npx tsc -p packages/sdk`, `npx tsc -p packages/server`, and `npx tsc -p tsconfig.json --noEmit`.
- Run `node scripts/boundary.mjs`, `node scripts/sdk-range.mjs`, and `node .agents/skills/do-spec/scripts/lint-prose.mjs .project/plans/plugin/20261225-1001-list-row-secrets-and-binding-check`.

## Resume

Wired `fileVaultBindings.allows` into `packages/server` plugin loading, updated `.project/briefs/the-host-keeps-a-machines-services.md`, and verified all SDK and server tests.
