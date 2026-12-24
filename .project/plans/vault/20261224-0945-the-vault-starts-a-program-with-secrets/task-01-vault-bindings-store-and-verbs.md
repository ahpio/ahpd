---
title: Vault bindings store and verbs
status: done
depends: []
layer: "server"
refs:
  - "[code://packages/server/src/config.ts](../../../../packages/server/src/config.ts) - `vaultPath()`"
  - "[code://packages/server/src/vault.ts](../../../../packages/server/src/vault.ts) - `fileVault` file store pattern"
  - "[code://packages/server/src/commands/vault.ts](../../../../packages/server/src/commands/vault.ts) - `declareVault` CLI and HTTP commands"
  - "[code://packages/server/src/commands/served.ts](../../../../packages/server/src/commands/served.ts) - `ServedFacts`"
---

## Objective

Add the sibling `vault.bindings.json` store at mode `0600` and expose `ahpd vault bind`, `ahpd vault unbind` and `ahpd vault bindings` on CLI and HTTP with scope checks.

## Files

- `UPDATE: packages/server/src/config.ts` - export `vaultBindingsPath()`.
- `UPDATE: packages/server/src/vault.ts` - export `VaultBindings`, `isBindingName` and `fileVaultBindings`.
- `UPDATE: packages/server/src/commands/served.ts` - add optional `vaultBindings` accessor on `ServedFacts`.
- `UPDATE: packages/server/src/commands/vault.ts` - add `vault.bind`, `vault.unbind` and `vault.bindings` commands with `mayWrite`/`mayList` checks.

## Steps

1. Export `vaultBindingsPath()` beside `vaultPath()` in `packages/server/src/config.ts`.
2. Implement `fileVaultBindings` in `packages/server/src/vault.ts` with mode `0600`, atomic writes and fail-closed validation.
3. Add optional `vaultBindings?(): VaultBindings` to `ServedFacts` in `packages/server/src/commands/served.ts`.
4. Add `vault.bind`, `vault.unbind` and `vault.bindings` in `packages/server/src/commands/vault.ts` enforcing `mayWrite` and `mayList`.

## Validation

- Run `vault-file.test.ts` and `vault-command.test.ts` covering bind, unbind, bindings, permissions and corrupt file handling.
- Run `./node_modules/.bin/tsc -p packages/server`.

## Resume

Completed on 2026-12-24; verified in `vault-file.test.ts` and `vault-command.test.ts`.
