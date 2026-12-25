---
title: Implied own secrets, vault bindings display, and offline vault plugin loading
status: done
depends: []
layer: "server vault and sdk types"
refs:
  - "[code://packages/sdk/src/types/plugin.ts](../../../../packages/sdk/src/types/plugin.ts) - `PluginManifest`"
  - "[code://packages/server/src/vault.ts](../../../../packages/server/src/vault.ts) - `isBindingName` and `fileVaultBindings`"
  - "[code://packages/server/src/plugins.ts](../../../../packages/server/src/plugins.ts) - manifest parsing and `loadPlugins`"
  - "[code://packages/server/src/commands/vaultexec.ts](../../../../packages/server/src/commands/vaultexec.ts) - `resolveVaultExecEnv`"
  - "[code://packages/server/src/commands/vault.ts](../../../../packages/server/src/commands/vault.ts) - `ahpd vault bindings`"
  - "[code://docs/server/VAULT.md](../../../../docs/server/VAULT.md) - vault docs"
---

## Objective

`vault exec` allows `<list>:<row>` (and `<list>:<instance>/<id>`) to read `host:<list>/<row>/<VAR>` without a bind line, loads offline vault plugins from `config.json`, and shows implied own secrets in `ahpd vault bindings`.

## Files

- `UPDATE: packages/sdk/src/types/plugin.ts:2049-2120` - add optional `offlineVault?: boolean` to `PluginManifest`.
- `UPDATE: packages/sdk/src/channels/owners.ts:37-42` - export `SECRET_SUBJECTS` and derive `SecretSubject` from it.
- `UPDATE: packages/sdk/src/index.ts` - export `SECRET_SUBJECTS` and `SecretSubject`.
- `UPDATE: packages/server/src/vault.ts:100-140` - allow `<list>:<instance>/<id>` in `isBindingName` and add `impliedOwnSecret` and `ownBindingOfSecret`, excluding `SECRET_SUBJECTS`.
- `UPDATE: packages/server/src/plugins.ts:555-930` - parse and validate `offlineVault` on manifests and add `loadOfflineVault`.
- `UPDATE: packages/server/src/commands/vaultexec.ts:140-175` - check `impliedOwnSecret`, load offline vault plugin when configured, and close it before spawn.
- `UPDATE: packages/server/src/commands/vault.ts:295-345` - include implied own secrets in `ahpd vault bindings`.
- `UPDATE: docs/server/VAULT.md` - document implied own secrets, instance labels, `vault bindings` implied output, and offline vault plugins.
- `UPDATE: .project/briefs/the-host-keeps-a-machines-services.md:175-245` - update lines 177, 217, and 229 for host-owned bindings and dropped `service:secrets`.
- `UPDATE: packages/server/test/vault-exec.test.ts` - test implied own secrets, `<list>:<instance>/<id>`, single-segment `<VAR>`, and offline vault plugin loading.
- `UPDATE: packages/server/test/vault-command.test.ts` - test implied own secrets in `ahpd vault bindings` and `<list>:<instance>/<id>` binds.

## Steps

1. Add `offlineVault?: boolean` to `PluginManifest` in `packages/sdk/src/types/plugin.ts` and parse it in `packages/server/src/plugins.ts`.
2. Export `SECRET_SUBJECTS` in `packages/sdk/src/channels/owners.ts` and `packages/sdk/src/index.ts`, then update `isBindingName`, `impliedOwnSecret`, and `ownBindingOfSecret` in `packages/server/src/vault.ts` to exclude `SECRET_SUBJECTS`.
3. Add `loadOfflineVault` in `packages/server/src/plugins.ts` to inspect manifests, require `offlineVault: true`, and load only that plugin.
4. Update `resolveVaultExecEnv` in `packages/server/src/commands/vaultexec.ts` to accept `impliedOwnSecret` and open the offline vault plugin when configured.
5. Update `vault.bindings` in `packages/server/src/commands/vault.ts` to show implied own secrets alongside explicit bindings.
6. Update `docs/server/VAULT.md` and `.project/briefs/the-host-keeps-a-machines-services.md`.
7. Add tests in `packages/server/test/vault-exec.test.ts` and `packages/server/test/vault-command.test.ts`.

## Validation

- Run `npx vitest run packages/server/test/vault-exec.test.ts packages/server/test/vault-command.test.ts packages/server/test/vault-file.test.ts packages/server/test/vault-port.test.ts` and confirm all pass.
- Run `npx tsc -p tsconfig.json --noEmit`, `npx tsc -p packages/sdk`, `npx tsc -p packages/server`, and `npx vitepress build docs`.
- Run `node .agents/skills/do-spec/scripts/lint-prose.mjs .project/plans/vault/20261225-0825-vault-exec-own-secrets-and-offline` and confirm zero findings.

## Resume

Implemented `offlineVault`, `<list>:<instance>/<id>` labels, implied own secrets in `vault exec` and `vault bindings`, `loadOfflineVault`, docs, brief updates, and tests.
