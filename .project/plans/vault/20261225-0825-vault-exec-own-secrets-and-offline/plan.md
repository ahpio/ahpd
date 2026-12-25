---
title: Vault exec implies own row secrets and loads offline vault plugins
domain: vault
status: built
priority: medium
created: 2026-12-25
revalidated: 2026-12-25
refs:
  - git://1e2e35a7b - ahpd main when planned
  - "[code://packages/server/src/vault.ts#L102-L210](../../../../packages/server/src/vault.ts#L102-L210) - `isBindingName` and `fileVaultBindings`"
  - "[code://packages/server/src/commands/vaultexec.ts#L140-L170](../../../../packages/server/src/commands/vaultexec.ts#L140-L170) - `resolveVaultExecEnv`"
  - "[code://packages/server/src/commands/vault.ts#L295-L345](../../../../packages/server/src/commands/vault.ts#L295-L345) - `ahpd vault bindings`"
  - "[code://packages/server/src/plugins.ts#L555-L930](../../../../packages/server/src/plugins.ts#L555-L930) - plugin manifest reading and `loadPlugins`"
  - "[code://packages/sdk/src/types/plugin.ts#L2049-L2120](../../../../packages/sdk/src/types/plugin.ts#L2049-L2120) - `PluginManifest`"
  - "[code://packages/sdk/src/channels/owners.ts#L37-L42](../../../../packages/sdk/src/channels/owners.ts#L37-L42) - `SECRET_SUBJECTS` and `SecretSubject`"
  - "[code://docs/server/VAULT.md](../../../../docs/server/VAULT.md) - vault CLI and `vault exec` docs"
---

## Goal

`ahpd vault exec <list>:<row>` can read the row's own secrets (`host:<list>/<row>/<VAR>`) without an explicit entry in `vault.bindings.json`, while shared secrets still require an operator-created binding.
Instance list rows use `<list>:<instance>/<id>` directly, and `ahpd vault bindings` displays implied own secrets beside explicit bindings.
`vault exec` loads an offline-declared vault plugin from `config.json` instead of assuming `vault.json`.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- Read `packages/server/src/vault.ts` and `packages/server/src/commands/vaultexec.ts` - confirmed `isBindingName` rejects `/` and `resolveVaultExecEnv` hardcodes `fileVault`.
- Read `packages/server/src/plugins.ts` - confirmed manifests are read without importing modules via `resolvePlugin` and `locate`, and `loadPlugins` applies a single spec cleanly.

### Runtime path

```
ahpd vault exec <label> --env K=<ref> -> impliedOwnSecret || bindings.allows -> loadOfflineVault (or fileVault) -> vault.get(ref) -> close plugin -> spawn child
```

### Gaps

- `isBindingName` rejects `<list>:<instance>/<id>` labels containing `/`.
- `resolveVaultExecEnv` requires an explicit `vault.bindings.json` entry even for `host:<list>/<row>/<VAR>`.
- `ahpd vault bindings` lists only `vault.bindings.json` entries and omits implied own secrets.
- `resolveVaultExecEnv` always reads `vault.json` and ignores configured `vault`-port plugins.

## Answers

| What | Source | Task |
| --- | --- | --- |
| No plugin write API for `vault.bindings.json`; operators manage shared bindings via `ahpd vault bind` and own secrets follow `host:<list>/<row>/<VAR>` | Softov, 2026-12-25, chose host-owned bindings and row own-secrets over a plugin binding write API | 01 |
| Allow safe `/` segments in binding labels for `<list>:<instance>/<id>`, implying single-segment `host:<list>/<rowKey>/<VAR>` | Softov, 2026-12-25, chose Option 1A (`<list>:<instance>/<id>`) over colon-mapped `<list>:<instance>:<id>` or plain-only | 01 |
| `vault exec` loads only the configured `vault`-port plugin from `config.json` when its manifest declares `offlineVault: true`, refuses without falling back to `vault.json` if not declared, and falls back to `fileVault` only when no vault plugin is configured | Softov, 2026-12-25, chose Option 2A (offline vault plugin loading) over refusing non-file vaults or deferring plugin loading | 01 |
| Exclude host record subjects (`SECRET_SUBJECTS`: `connector`, `agent`, `tunnel`) from `impliedOwnSecret` and `ownBindingOfSecret` so they still require explicit `ahpd vault bind` lines | Softov, 2026-12-25, chose "exclude host subjects" over a separate `host:list/...` prefix or keeping implied access for them | 01 |

## Proposed architecture

- **Data flow** - `impliedOwnSecret(label, secret)` matches `<list>:<rowKey>` against `host:<list>/<rowKey>/<VAR>` with a single `<VAR>` segment, excluding `SECRET_SUBJECTS`; `ownBindingOfSecret(secret)` derives implied labels for `ahpd vault bindings`.
- **Event flow** - `loadOfflineVault` checks manifests without importing unrelated modules, enforces `offlineVault: true`, applies the vault plugin, and closes it before spawn.
- **State flow** - `vault.bindings.json` remains version 1 and operator-owned; implied own secrets are derived live from the vault's secret names.
- **Layer responsibilities** - `packages/sdk`: `PluginManifest.offlineVault` type and `SECRET_SUBJECTS` const array · `packages/server`: `isBindingName`, `impliedOwnSecret`, `ownBindingOfSecret`, `loadOfflineVault`, `resolveVaultExecEnv`, `vault.bindings` implied output, tests, and docs.
- **Source-of-truth files** - [`code://packages/server/src/vault.ts`](../../../../packages/server/src/vault.ts), [`code://packages/server/src/plugins.ts`](../../../../packages/server/src/plugins.ts), [`code://packages/server/src/commands/vaultexec.ts`](../../../../packages/server/src/commands/vaultexec.ts), [`code://packages/server/src/commands/vault.ts`](../../../../packages/server/src/commands/vault.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - Implied own secrets and offline vault plugin](task-01-own-secrets-and-offline-vault.md) | done | - |

## Risks and tradeoffs

- Prefix overlap between `<list>:<instance>` and `<list>:<instance>/<id>` - restricting `<VAR>` to one segment with no `/` guarantees `deploy:staging` never reads `host:deploy/staging/web/KEY`.
- Vault plugin runs on every `vault exec` start as the unit's OS user - documented explicitly in `docs/server/VAULT.md`, and the plugin's closers run before spawning the child.

## Resume state

- **Done so far:** Task 01 completed (2026-12-25).
- **Next action:** None; plan is built.
- **Watch out for:** Never fall back to `vault.json` when an enabled `vault`-port plugin is configured in `config.json`.

## Final verification checklist

- [x] `isBindingName` accepts `<list>:<instance>/<id>` and rejects malformed slashes and segments.
- [x] `vault exec` implies `host:<list>/<rowKey>/<VAR>` with single-segment `<VAR>`, excludes `SECRET_SUBJECTS`, and still requires bindings for shared secrets.
- [x] `vault exec` loads only an `offlineVault: true` vault plugin from `config.json`, refuses undeclared ones without falling back, and runs closers before spawn.
- [x] `ahpd vault bindings` displays implied own secrets alongside explicit bindings with visibility checks.
- [x] `docs/server/VAULT.md` and `.project/briefs/the-host-keeps-a-machines-services.md` are updated and all tests/builds pass.
