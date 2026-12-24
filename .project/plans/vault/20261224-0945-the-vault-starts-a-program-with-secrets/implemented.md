---
title: The vault starts a program with its secrets - implemented
date: 2026-12-24
refs:
  - "[code://packages/server/src/config.ts](../../../../packages/server/src/config.ts) - `vaultBindingsPath()`"
  - "[code://packages/server/src/vault.ts](../../../../packages/server/src/vault.ts) - `fileVaultBindings` sibling store at mode `0600`"
  - "[code://packages/server/src/commands/vault.ts](../../../../packages/server/src/commands/vault.ts) - `vault bind`, `unbind`, `bindings` and CLI-only `vault exec` help"
  - "[code://packages/server/src/commands/vaultexec.ts](../../../../packages/server/src/commands/vaultexec.ts) - `parseVaultExec`, `resolveVaultExecEnv` and `runVaultExec`"
  - "[code://packages/server/src/main.ts](../../../../packages/server/src/main.ts) - standalone `vault exec` CLI dispatch"
  - "[code://packages/server/test/vault-exec.test.ts](../../../../packages/server/test/vault-exec.test.ts) - vault exec test suite"
  - "[code://docs/server/VAULT.md](../../../../docs/server/VAULT.md) - vault CLI documentation"
---

`ahpd vault exec` now launches any program directly with bound vault secrets in its environment while no daemon runs.
Per-name bindings live in sibling `vault.bindings.json` at mode `0600`, managed through `ahpd vault bind`, `unbind` and `bindings`.

## What was built

- [`code://packages/server/src/config.ts`](../../../../packages/server/src/config.ts) and [`code://packages/server/src/vault.ts`](../../../../packages/server/src/vault.ts) - added `vaultBindingsPath()` and `fileVaultBindings` (mode `0600`, atomic writes, fail-closed validation).
- [`code://packages/server/src/commands/vault.ts`](../../../../packages/server/src/commands/vault.ts), [`code://packages/server/src/commands/served.ts`](../../../../packages/server/src/commands/served.ts) and [`code://packages/server/src/commands/run.ts`](../../../../packages/server/src/commands/run.ts) - added `vault bind`, `unbind` and `bindings` with `mayWrite`/`mayList` checks and CLI-only `vault exec` help.
- [`code://packages/server/src/commands/vaultexec.ts`](../../../../packages/server/src/commands/vaultexec.ts) and [`code://packages/server/src/main.ts`](../../../../packages/server/src/main.ts) - added standalone `vault exec` supporting `--env`, `--clear-env`, fail-closed binding checks, `shell: false`, signal forwarding and `128+N` signal exit codes.
- [`code://packages/server/test/vault-file.test.ts`](../../../../packages/server/test/vault-file.test.ts), [`code://packages/server/test/vault-command.test.ts`](../../../../packages/server/test/vault-command.test.ts) and [`code://packages/server/test/vault-exec.test.ts`](../../../../packages/server/test/vault-exec.test.ts) - tested bindings storage, scope rules, HTTP exclusion, env injection, no-shell execution and `--clear-env`.
- [`code://docs/server/VAULT.md`](../../../../docs/server/VAULT.md) and [`code://docs/server/REMOTE.md`](../../../../docs/server/REMOTE.md) - documented binding verbs and `vault exec`.

## Verified

- `vault-file.test.ts`, `vault-command.test.ts`, `vault-exec.test.ts`, `teardown-check.test.ts` and `strippable.test.ts` passed.
- `scripts/boundary.mjs`, `lint-prose.mjs`, `plans.mjs`, `tsc -p packages/server`, `tsc -p tsconfig.json --noEmit` and `vitepress build docs` passed.

## Departures from the plan

- Removed `--vault <file>` after PR #799 review so `vault exec` always reads `vaultPath()` and enforces `vault.bindings.json` fail-closed.

## Left for later

- `@ahpd/services` integration for native `LoadCredential=` and per-service cross-user vault files.
