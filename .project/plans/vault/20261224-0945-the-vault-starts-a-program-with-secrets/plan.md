---
title: The vault starts a program with its secrets
domain: vault
status: built
priority: high
created: 2026-12-24
revalidated: 2026-12-24
refs:
  - git://a18a9635a - last commit holding briefs/the-vault-starts-a-program-with-its-secrets.md, which this plan covers
  - "[code://packages/server/src/vault.ts](../../../../packages/server/src/vault.ts) - `fileVault` plain JSON store at mode 0600"
  - "[code://packages/server/src/commands/vault.ts](../../../../packages/server/src/commands/vault.ts) - `ahpd vault set`, `delete` and `list` commands"
  - "[code://packages/server/src/main.ts](../../../../packages/server/src/main.ts) - CLI entry point and argv parsing"
  - "[code://packages/server/src/config.ts#L1060](../../../../packages/server/src/config.ts#L1060) - `vaultPath()`"
  - "[code://docs/server/VAULT.md](../../../../docs/server/VAULT.md) - vault CLI reference"
---

## Goal

Add `ahpd vault exec` so a supervisor or script can start any program with secrets from the vault injected into the child's environment while ahpd is stopped.
Add a sibling `vault.bindings.json` allowlist and binding commands so each named program can read only the secret names bound to it.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `grep -rn "declareVault\|vaultPath" packages/server/src/` - found vault CLI registration in `commands/registry.ts` and `commands/served.ts`.
- `grep -rn "vault-bindings\|vaultBindings" packages/ .project/` - confirmed no vault binding store existed before this plan.

### Runtime path

```
ahpd vault exec <name> --env K=<ref> [--clear-env] -- <argv> -> parse & check vault.bindings.json -> read vault.json -> spawn(argv[0], argv.slice(1), { env, stdio: 'inherit', shell: false })
```

### Gaps

- `ahpd vault` has only `set`, `delete` and `list` and cannot launch a child process with vault secrets.
- No per-name secret binding store or CLI/HTTP management commands exist.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Add sibling `vault.bindings.json` (mode `0600`) with `vault bind`, `unbind`, `bindings` (CLI + HTTP) and enforce bindings fail-closed in `vault exec <name>` | Softov, 2026-12-24 | 01, 02 |
| Read local `vault.json` only (no `--vault` flag) so `vault.bindings.json` is never bypassed; defer cross-user secret delivery to `@ahpd/services` / `LoadCredential=` | Softov, 2026-12-24 (PR #799 review) | 02 |
| Inherit parent `process.env` with `--env K=<ref>` injected and optional `--clear-env`; omit `--set K=V` | Softov, 2026-12-24 | 02 |
| Keep `vault exec` CLI-only (never exposed over HTTP `/api`), spawn with `shell: false`, forward signals and propagate child exit code | `(defaulted: RCE prevention and supervisor compatibility)` | 02 |

## Proposed architecture

- **Data flow** - `fileVaultBindings` keeps `{ version: 1, bindings: Record<string, string[]> }` in `vault.bindings.json` at mode `0600`.
  `vault exec` parses args before `--` and checks every `--env` secret fail-closed against `vault.bindings.json`.
  It loads values from `vault.json` and injects them only into the child's `env`.
- **Event flow** - `vault exec` runs standalone in `main.ts` with no daemon, forwarding `SIGTERM`, `SIGINT` and `SIGHUP` to the child and exiting with its exact status.
- **State flow** - `vault bind`, `unbind` and `bindings` enforce existing `mayWrite` / `mayList` scope rules (`host:`, `team:`, `user:`) over CLI and HTTP.
- **Layer responsibilities** - `@ahpd/server`: `vaultBindingsPath`, `fileVaultBindings`, `vault.ts` verbs, `vaultexec.ts` runner and `main.ts` dispatch · `docs`: `VAULT.md` and `REMOTE.md`.
- **Source-of-truth files** - [`code://packages/server/src/vault.ts`](../../../../packages/server/src/vault.ts), [`code://packages/server/src/commands/vault.ts`](../../../../packages/server/src/commands/vault.ts), [`code://packages/server/src/main.ts`](../../../../packages/server/src/main.ts).

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - Vault bindings store and verbs](task-01-vault-bindings-store-and-verbs.md) | done | - |
| [02 - Vault exec CLI, tests and docs](task-02-vault-exec-cli-tests-and-docs.md) | done | 01 |

## Risks and tradeoffs

- Intercepting `vault exec` before `@cofold/terminal` in `main.ts` prevents child flags after `--` (like `--json`, `--help`, `-v`, `--remote`) from colliding with `ahpd`'s own flags while preserving `ahpd vault exec --help`.
- Never quoting raw vault JSON or secret values in error messages prevents leaking credentials to logs or stderr.

## Resume state

- **Done so far:** Tasks 01 and 02 completed on 2026-12-24; see [implemented.md](implemented.md).
- **Next action:** none.
- **Open questions:** none.
- **Watch out for:** Use `clearFolder` in all test teardowns and never expose `vault exec` on the HTTP `/api` surface.

## Final verification checklist

- [x] `node scripts/boundary.mjs` passes
- [x] `node .agents/skills/do-spec/scripts/lint-prose.mjs .project/plans/vault/20261224-0945-the-vault-starts-a-program-with-secrets/` passes
- [x] `./node_modules/.bin/tsc -p packages/server` and `./node_modules/.bin/tsc -p tsconfig.json --noEmit` pass
- [x] `vault-file.test.ts`, `vault-command.test.ts`, `vault-exec.test.ts` and `teardown-check.test.ts` pass
- [x] `./node_modules/.bin/vitepress build docs` passes
