---
title: Vault exec CLI, tests and docs
status: done
depends:
  - task-01-vault-bindings-store-and-verbs.md
layer: "server, docs"
refs:
  - "[code://packages/server/src/main.ts](../../../../packages/server/src/main.ts) - CLI entry point"
  - "[code://packages/server/src/commands/vault.ts](../../../../packages/server/src/commands/vault.ts) - CLI help registration"
  - "[code://packages/server/test/vault-command.test.ts](../../../../packages/server/test/vault-command.test.ts) - vault CLI/HTTP tests"
  - "[code://docs/server/VAULT.md](../../../../docs/server/VAULT.md) - vault docs"
  - "[code://docs/server/REMOTE.md](../../../../docs/server/REMOTE.md) - HTTP API grants table"
---

## Objective

Implement the CLI-only `ahpd vault exec` runner with fail-closed binding checks, `--clear-env`, direct argv spawning, signal forwarding, tests and docs.

## Files

- `CREATE: packages/server/src/commands/vaultexec.ts` - parse `vault exec` flags, verify bindings, read secrets and spawn child directly without a shell.
- `UPDATE: packages/server/src/main.ts` - dispatch `vault exec` before `@cofold/terminal` unless `--help` appears before `--`.
- `UPDATE: packages/server/src/commands/vault.ts` - register CLI-only `vault.exec` entry for `--help` discoverability (omitted when `served !== undefined`).
- `UPDATE: packages/server/test/vault-file.test.ts` - test `fileVaultBindings` persistence, mode `0600` and fail-closed errors.
- `UPDATE: packages/server/test/vault-command.test.ts` - test `vault bind`, `unbind`, `bindings` and confirm `vault exec` is absent from HTTP.
- `CREATE: packages/server/test/vault-exec.test.ts` - test env injection, binding refusal, missing secret refusal, `--clear-env`, no shell and exit codes.
- `UPDATE: docs/server/VAULT.md` - document `vault bind`, `unbind`, `bindings` and `vault exec`.
- `UPDATE: docs/server/REMOTE.md` - add `vault bind`, `unbind` and `bindings` to the remote grants table.

## Steps

1. Create `packages/server/src/commands/vaultexec.ts` with `parseVaultExec` and `runVaultExec`.
2. Wire `vault exec` early dispatch in `packages/server/src/main.ts` while letting `ahpd vault exec --help` reach help rendering.
3. Register a CLI-only `vault.exec` command in `declareVault` when `served === undefined`.
4. Add unit and subprocess tests in `vault-file.test.ts`, `vault-command.test.ts` and `vault-exec.test.ts`.
5. Update `docs/server/VAULT.md` and `docs/server/REMOTE.md`.

## Validation

- Run `vault-file.test.ts`, `vault-command.test.ts`, `vault-exec.test.ts` and `teardown-check.test.ts`.
- Run `node scripts/boundary.mjs`, `./node_modules/.bin/tsc -p tsconfig.json --noEmit` and `./node_modules/.bin/vitepress build docs`.

## Resume

Completed on 2026-12-24; removed `--vault` during PR #799 review so `vault.bindings.json` is never bypassed.
