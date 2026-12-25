---
title: Vault exec implies own row secrets and loads offline vault plugins - implemented
date: 2026-12-25
refs:
  - git://1e2e35a7b
  - "[code://packages/sdk/src/types/plugin.ts](../../../../packages/sdk/src/types/plugin.ts)"
  - "[code://packages/sdk/src/channels/owners.ts](../../../../packages/sdk/src/channels/owners.ts)"
  - "[code://packages/server/src/vault.ts](../../../../packages/server/src/vault.ts)"
  - "[code://packages/server/src/plugins.ts](../../../../packages/server/src/plugins.ts)"
  - "[code://packages/server/src/commands/vaultexec.ts](../../../../packages/server/src/commands/vaultexec.ts)"
  - "[code://packages/server/src/commands/vault.ts](../../../../packages/server/src/commands/vault.ts)"
  - "[code://docs/server/VAULT.md](../../../../docs/server/VAULT.md)"
---

`ahpd vault exec` implies read access to `host:<list>/<row>/<VAR>` for `<list>:<row>` and `<list>:<instance>/<id>` labels.
`ahpd vault bindings` displays implied secrets beside explicit ones, and `vault exec` loads offline-declared vault plugins from `config.json`.

## What was built

- [`code://packages/sdk/src/types/plugin.ts`](../../../../packages/sdk/src/types/plugin.ts) - added optional `offlineVault?: boolean` to `PluginManifest`.
- [`code://packages/sdk/src/channels/owners.ts`](../../../../packages/sdk/src/channels/owners.ts) - exported `SECRET_SUBJECTS` (`connector`, `agent`, `tunnel`) and derived `SecretSubject` from it (re-exported in [`code://packages/sdk/src/index.ts`](../../../../packages/sdk/src/index.ts)).
- [`code://packages/server/src/vault.ts`](../../../../packages/server/src/vault.ts) - allowed safe `<list>:<instance>/<id>` labels in `isBindingName` and added `parseRowBindingLabel`, `impliedOwnSecret`, and `ownBindingOfSecret`, excluding `SECRET_SUBJECTS`.
- [`code://packages/server/src/plugins.ts`](../../../../packages/server/src/plugins.ts) - parsed `offlineVault` on manifests and added `loadOfflineVault` to load only the configured vault plugin.
- [`code://packages/server/src/commands/vaultexec.ts`](../../../../packages/server/src/commands/vaultexec.ts) - checked `impliedOwnSecret` alongside `vault.bindings.json`, opened offline vault plugins when configured, and ran plugin closers before spawning the child.
- [`code://packages/server/src/commands/vault.ts`](../../../../packages/server/src/commands/vault.ts) - displayed implied own secrets beside explicit bindings in `ahpd vault bindings`.
- [`code://docs/server/VAULT.md`](../../../../docs/server/VAULT.md) - documented implied own secrets, instance labels, `vault bindings` implied output, and offline vault plugin execution rules.

## Verified

- `packages/server/test/vault-exec.test.ts`, `packages/server/test/vault-command.test.ts`, `packages/server/test/vault-file.test.ts`, and `packages/server/test/vault-port.test.ts` passed.
- `tsc -p tsconfig.json --noEmit`, `tsc -p packages/sdk`, `tsc -p packages/server`, `boundary.mjs`, `sdk-range.mjs`, `lint-prose.mjs`, `plans.mjs`, and `vitepress build docs` passed.

## Departures from the plan

- None.

## Left for later

- None.
