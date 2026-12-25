---
title: Services plugin launchd kind
domain: plugin
status: built
priority: medium
created: 2026-12-25
revalidated: 2026-12-25
requires:
  - plans/plugin/20261225-1132-services-core-and-systemd/plan.md
  - plans/plugin/20261225-1438-root-only-plugin-options/plan.md
refs:
  - git://3d0def204 - ahpd main after PR #810 merged
  - "[briefs/the-host-keeps-a-machines-services.md](../../../briefs/the-host-keeps-a-machines-services.md) - services and deploy brief"
  - "[code://packages/services/src/systemd/units.ts#L280-L435](../../../../packages/services/src/systemd/units.ts#L280-L435) - systemd WorkingDirectory specifier handling from PR #810"
  - "[code://packages/services/src/systemd/index.ts#L1-L328](../../../../packages/services/src/systemd/index.ts#L1-L328) - reference ServiceKindAdapter implementation"
  - "[code://packages/services/src/core/register.ts#L60-L280](../../../../packages/services/src/core/register.ts#L60-L280) - generic ServiceKindAdapter registration and live fields"
  - "[code://packages/services/src/plugin.ts#L140-L195](../../../../packages/services/src/plugin.ts#L140-L195) - OS kind selection and registration"
  - "[code://packages/server/src/service.ts#L140-L420](../../../../packages/server/src/service.ts#L140-L420) - existing launchctl and plist conventions in ahpd"
---

## Goal

Ship PR 2 of the staged services rollout: the macOS `launchd` user-agent kind in `@ahpd/services`.
Fold the small #810 `systemd` `WorkingDirectory=` specifier follow-up into PR 2 as its own commit.
The `launchd` kind matches `systemd` on lifecycle, drift adoption, secrets, logs, and safety.
It also surfaces saved-versus-applied state (`pendingApply`) because `launchd` needs `bootout` and `bootstrap` to apply plist edits.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- Read `packages/server/src/service.ts` - confirmed existing `launchctl bootout`/`bootstrap` calls against `gui/<uid>`, `~/Library/LaunchAgents`, and XML escaping.
- Read `packages/services/src/systemd/units.ts`, `sidecar.ts`, and `index.ts` - confirmed the `ServiceKindAdapter` pattern, `allowedUsers` guard, sidecar format, and `WorkingDirectory=` specifier decoding.
- Read `packages/services/src/core/register.ts`, `schema.ts`, `types.ts`, `plugin.ts`, and `package.json` - confirmed `editTakesEffect` exists on capabilities, `pendingApply`/`appliedVersion` are not yet projected onto rows, and `contracts.kinds` currently lists only `systemd`.

### Runtime path

```
x-ahpd/invokeOperation (x-ahpd-services://) -> listChannel (grants, secrets, rowOperations) -> @ahpd/services core (policy, pendingApply, changelog, monitor) -> launchd adapter (XML plist files, sidecar JSON, launchctl gui/<uid>, log files)
```

### Gaps

- A hand-edited `systemd` unit with an unescaped specifier in `WorkingDirectory=` (like `%h`) decodes as literal `%h` and gets rewritten as `%%h`.
- `src/core/` does not yet project `appliedVersion` and `pendingApply` live fields onto rows for kinds whose `editTakesEffect` is `apply-and-restart`.
- No `packages/services/src/launchd/` adapter, XML plist parser/renderer, or `launchctl` client exists yet.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Fold the #810 `WorkingDirectory=` specifier follow-up into PR 2 as its own commit | Softov, 2026-12-25, PR 2 kickoff | 01 |
| Save never interrupts a running service; for `apply-and-restart` kinds (`launchd`), save writes the plist and marks the row `pendingApply` while showing saved vs applied until explicit `apply` or `restart` | Softov, 2026-12-25, chose Option 2A adjusted over implicit restart | 02, 03 |
| Carry over PR 1 safety rules unchanged: escape every plist value and refuse control characters, `configure` runs no code, new `env` name needs `service:command`, `remoteCommands: false` blocks root too, `accept` adopts disk plists, `allowedUsers` gates `~/Library/LaunchAgents` execution, and secrets use `ahpd vault exec service:<row>` | Softov, 2026-12-25, PR 2 kickoff | 03, 04 |
| Flag unescaped `%` specifiers in `systemd` `WorkingDirectory=` as `unclassified` drift (`service:command` to accept), keep raw line verbatim when later edits do not touch `cwd`, and write a literal path on explicit `cwd` change | Softov, 2026-12-25, chose "1A" over refusing edits or keeping raw with no explicit check | 01 |
| Offer `launchd/apply` only on loaded agents so it never starts a stopped service; stopped agents show `start`, which bootstraps the saved plist | Softov, 2026-12-25, chose "2B" over offering `apply` on stopped rows | 02, 03 |
| Write `launchd` stdout and stderr to one combined `<logDir>/<name>.log` file | Softov, 2026-12-25, chose "3A" over separate `.out.log` and `.err.log` files | 03 |
| Refuse every unsupported `launchd` field and cron range or step by name (`dependsOn`, `memory`, `schedule.timezone`, cron ranges/steps/lists, non-TERM `stop.signal`, `type: 'notify'`, `reload.argv`) | Softov, 2026-12-25, chose "4A" over expanding small cron lists | 03 |
| Protect `plainEnv`, `systemd.prefix`, `launchd.prefix`, `systemd.unitDir`, `launchd.agentDir`, `launchd.logDir`, and `changeLog` with a generic host root-only schema marker shipped in its own PR before PR 2 | Softov, 2026-12-25, chose "root-only marker in its own PR" over making paths file-only, keeping everything writable, or building it inside PR 2 | 03 |
| Name the launchd prefix option `launchd.labelPrefix` (matching the brief) and mark `launchd.labelPrefix`, `launchd.agentDir`, and `launchd.logDir` as `rootOnly: true` | Softov, 2026-12-25, chose "`labelPrefix`" over `prefix` | 03 |

## Proposed architecture

- **Commit 1 (`systemd` follow-up)** - Fix `WorkingDirectory=` unescaped specifier handling in `packages/services/src/systemd/units.ts` and `sidecar.ts` per Softov's answer to Open Question 1.
- **Commit 2 (`launchd` kind)** - Project `appliedVersion` and `pendingApply` in `src/core/`, then build `src/launchd/` and wire it into `plugin.ts` and `package.json`.
- **Data flow** - `plist.ts` parses and renders XML plist 1.0 files (`<labelPrefix><name>.plist`) with no external XML dependency.
  It escapes XML values, refuses control characters, preserves unmanaged keys, and wraps `$secret` env entries with `ahpd vault exec service:<row>`.
- **Event flow** - `monitor.ts` tracks drift, gave-up restarts, and health checks across `launchd` rows using the same `ServiceKindAdapter` interface, with `src/core/` never naming `launchd`.
- **State flow** - `launchctl.ts` wraps `launchctl` subcommands behind an injectable `RunCommand` runner so tests run deterministically on Linux, macOS, and Windows.
- **Layer responsibilities** - `src/systemd/`: #810 fix · `src/core/`: `appliedVersion` and `pendingApply` · `src/launchd/`: plist, sidecar, `launchctl`, adapter · `plugin.ts` and `package.json`: macOS defaults and contracts.
- **Source-of-truth files** - [`code://packages/services/src/core/types.ts`](../../../../packages/services/src/core/types.ts), [`code://packages/services/src/core/register.ts`](../../../../packages/services/src/core/register.ts), [`code://packages/services/src/systemd/units.ts`](../../../../packages/services/src/systemd/units.ts), [`code://packages/services/src/plugin.ts`](../../../../packages/services/src/plugin.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - Systemd WorkingDirectory specifier follow-up](task-01-systemd-cwd-specifiers.md) | done | - |
| [02 - Core saved-vs-applied state projection](task-02-core-pending-apply.md) | done | 01 |
| [03 - Launchd kind adapter and plist renderer](task-03-launchd-kind.md) | done | 02 |
| [04 - Launchd tests, manifest, and verification](task-04-launchd-tests-and-docs.md) | done | 03 |

## Risks and tradeoffs

- `~/Library/LaunchAgents` runs processes as ahpd's OS user, giving them access to `vault.json`, users token files, and the connection token.
  Gate create, start, adopt, and mutating operations behind file-only `allowedUsers` naming ahpd's OS user, matching `systemd`.
- Hand-written XML plists may use binary plist format or custom XML entities (`DOCTYPE`).
  Refuse binary plists and entity declarations cleanly with `INVALID_PARAMS` rather than guessing or executing entity expansion.
- `launchctl` is macOS-only and unavailable on Linux and Windows CI runners.
  Inject `RunCommand` into `createLaunchdKind` so every `launchd` test runs deterministically on every CI runner.

## Resume state

- **Done so far:** All four tasks built and verified; see [implemented.md](implemented.md).
- **Next action:** Wait for Softov's PR 2 review and merge before planning PR 3 (`@ahpd/deploy`).
- **Watch out for:** Keep Commit 1 separate from Commit 2, keep `src/core/` free of kind names, and never import `@ahpd/deploy`.

## Final verification checklist

- [x] Commit 1 resolves `WorkingDirectory=` unescaped specifier handling in `systemd` with tests.
- [x] `src/core/` projects `appliedVersion` and `pendingApply` kind-agnostically without naming any kind.
- [x] `launchd` escapes XML, refuses control characters, enforces `allowedUsers`, supports `vault exec`, adopts prefixed plists, and handles `unreachable`.
- [x] All tests, `pnpm build`, `pnpm typecheck`, `pnpm boundary`, `pnpm sdk-range`, `lint-prose.mjs`, `plans.mjs`, and `vitepress build docs` pass.
