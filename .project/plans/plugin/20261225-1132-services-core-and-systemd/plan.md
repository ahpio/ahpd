---
title: Services plugin core and systemd kind
domain: plugin
status: built
priority: medium
created: 2026-12-25
revalidated: 2026-12-25
requires:
  - plans/plugin/20261225-1108-list-create-rowkey-and-mismatch/plan.md
refs:
  - git://ed38d0391 - ahpd main after PR #809 merged
  - "[briefs/the-host-keeps-a-machines-services.md](../../../briefs/the-host-keeps-a-machines-services.md) - services and deploy brief"
  - "[code://packages/sdk/src/lists/channel.ts#L1120-L1200](../../../../packages/sdk/src/lists/channel.ts#L1120-L1200) - `listChannel` create, secrets, and mismatch warning"
  - "[code://packages/sdk/src/types/lists.ts#L224-L360](../../../../packages/sdk/src/types/lists.ts#L224-L360) - `ListKind` hooks"
  - "[code://packages/server/src/service.ts#L1-L180](../../../../packages/server/src/service.ts#L1-L180) - `systemctl --user` conventions"
  - "[code://packages/messaging/src/plugin.ts#L1-L151](../../../../packages/messaging/src/plugin.ts#L1-L151) - sibling plugin registering lists, kinds, grants, tools, and trigger types"
  - "[code://docs/plugins/PLUGINS.md#L980-L1005](../../../../docs/plugins/PLUGINS.md#L980-L1005) - SDK list docs"
---

## Goal

Ship `@ahpd/services` core and its `systemd` user-manager kind as PR 1 of the staged services rollout.
Fold the two small SDK follow-ups from PR #809 into PR 1 as their own commit.
Services manage lifecycle, drift, health, change logs, row actions, and secrets on one machine without depending on `@ahpd/deploy`.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- Read `.project/briefs/the-host-keeps-a-machines-services.md` - verified neutral record fields, capabilities, grants, `systemd` unit layout, alerts, change log, and options.
- Read `packages/messaging/package.json`, `packages/messaging/src/plugin.ts`, and `.github/workflows/ci.yml` - confirmed workspace package manifest shape, `pnpm-lock.yaml`, root `build` script, `tsconfig.json` paths, `boundary.mjs`, and `sdk-range.mjs` checks.
- Read `packages/sdk/src/lists/channel.ts` and `packages/sdk/src/types/lists.ts` - confirmed the two small #809 follow-up locations (`rowKey` wording and keeping `plannedCreateKey` on non-secret owned creates).

### Runtime path

```
x-ahpd/invokeOperation (x-ahpd-services://) -> listChannel (grants, secrets, rowOperations) -> @ahpd/services core (policy, changelog, monitor) -> systemd adapter (unit/timer files, sidecar JSON, systemctl/journalctl --user)
```

### Gaps

- Two small #809 SDK follow-ups remain (`rowKey` wording for kinds with owned instances, and key-mismatch warning on owned creates without secrets).
- No `packages/services` package exists yet in the workspace.
- No neutral service core, policy/grant checker, JSONL change log, periodic monitor, or `systemd` kind adapter exists.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Fold the two #809 SDK follow-ups (`rowKey` doc wording and mismatch warning on owned creates without secrets) into PR 1 as their own commit | Softov, 2026-12-25, chose "fix in the services PR" over pushing them to #809 | 01 |
| Stage into three PRs: (1) `@ahpd/services` core + `systemd`, (2) `launchd` kind, (3) `@ahpd/deploy`; services never imports deploy and core never names a kind | Softov, 2026-12-25, chose Option 5B (three PRs) over combining all in one PR | 02, 03, 04 |
| Single-machine list (`instances: false`) on `x-ahpd-services`, rows `service://<name>`, display `placement: 'manage'` | Softov, 2026-12-25, chose Option 1A (`instances: false`) over multi-machine instances | 02 |
| Save never interrupts a running service; `systemd` (`editTakesEffect: 'apply'`) writes unit and runs `daemon-reload` even with drift elsewhere, keeping other drift alerts and logging which drifted units were loaded | Softov, 2026-12-25, chose Option 2A adjusted and "reload anyway and keep the alert" over blocking reload or refusing save | 03 |
| Map visibility to `service:get`, set `controlGrant: 'service:control'`, drop `service:secrets`, add `configure` (`service:configure`) and `setCommand` (`service:command`, gated by `readOnly: true` `remoteCommands`), and check field-level grants row-aware inside `create` and `update` | Softov, 2026-12-25, chose Option 3A broadened, focused operations, and host-owned bindings dropping `service:secrets` | 02 |
| Expose `accept` via `rowOperations` on drifted rows only (`service:command` for command or unclassified drift, else `service:configure`), requiring exact `ifVersion`, never restarting, not requiring `remoteCommands`, with per-row drift caching | Softov, 2026-12-25, chose Option 4B and dynamic `accept` via `rowOperations` over a static operation | 02, 03 |
| Expose row actions via `rowOperations` with concrete `service:` grants (no generic `action` fallback) | Softov, 2026-12-25, chose `rowOperations` over generic `action` fallback | 02 |
| Split `env` (secrets only, `secret: true`) and `plainEnv` (names in plugin `plainEnv` option), refusing duplicates, `{ fromEnv }`, and secrets on non-host instances; `configure` form always sends full `env` (kept secrets as `""`) | Softov, 2026-12-25, chose two fields (`env` and `plainEnv`), services-enforced unit limits, and full-`env` `configure` form | 02, 04 |
| Deliver secrets via `ahpd vault exec service:<row> --env VAR=<ref> ... -- <argv>` for ahpd's own OS user only; refuse `$secret` env on other users; add `NotifyAccess=all` only when `Type=notify`; check shared refs read-only via `host.vaultBindingAllows` and audit every secret edit and missing-binding refusal | Softov, 2026-12-25, chose `ahpd vault exec` own-user-only and read-only host bindings over a plugin binding write API or `LoadCredential=` in PR 1 | 02, 03 |
| `remoteCommands: false` blocks every caller including root; error messages name both ways (edit unit file + `accept`, or set `remoteCommands: true` in `config.json`) | Softov, 2026-12-25, chose "`remoteCommands: false` blocks every caller, root too" over allowing root | 02 |
| Group agent tools with write tools opt-in (`optIn: true`): always on (`service_list`, `service_get`, `service_logs`, `service_control`, `service_actions`, `service_action`) and opt-in (`service_configure`, `service_set_command`, `service_create`, `service_remove`), all relaying session owner grants through `x-ahpd/invokeOperation` | Softov, 2026-12-25, chose "grouped, with write tools opt-in" over all on, read/control only, or one tool per operation | 02 |
| Name the read-only unit-source field `provenance` (`owned`, `inherited`, `overridden`, `foreign`) and update the services brief | Softov, 2026-12-25, chose "`provenance`" over `origin` and `managedBy` | 02, 04 |
| Treat a prefixed `ahpd-<name>.service` file with no sidecar as drifted (`provenance: 'owned'`) and let `accept` (`service:command`, ignoring `remoteCommands`, exact `ifVersion`) adopt it and write the sidecar; document this disk-first workflow | Softov, 2026-12-25, chose "drifted row, and `accept` adopts it" over treating it as foreign | 03, 04 |
| `systemd --user` refuses to create, start, or adopt rows unless file-only (`readOnly: true`) `allowedUsers` names ahpd's own OS user (rows stay read-only until then, error gives exact config change); explicit `user` on a row is refused by name; document plainly what opting in gives a service | Softov, 2026-12-25, chose "runs services only with a file opt-in" over always running as ahpd's user or allowing explicit `user` | 02, 03, 04 |
| Adding a new `env` name not already on the row and not declared in `settings.schema` needs `service:command` plus `remoteCommands`; `service:configure` edits values of names already on the row, `settings.values`, and `plainEnv` names from the option's list; update brief grants table so `service:configure` runs no code | Softov, 2026-12-25, chose "new env name needs `service:command`" over configure plus a blocklist or configure with any name | 02, 04 |

## Proposed architecture

- **Commit 1 (SDK follow-ups)** - Fix `ListKind.rowKey` docs in `packages/sdk/src/types/lists.ts` and `docs/plugins/PLUGINS.md`, keep `plannedCreateKey` on non-secret owned creates in `packages/sdk/src/lists/channel.ts`, and test the warning in `packages/sdk/test/list-secrets.test.ts`.
- **Commit 2 (`@ahpd/services` core + `systemd`)** - Add `packages/services/` with strict separation between kind-agnostic core (`src/core/`) and the `systemd` adapter (`src/systemd/`).
- **Data flow** - `registerServiceKind` registers any `ServiceKindAdapter` as a `runtime` `ListKind`.
  It enforces field-level row grants, `remoteCommands`, `allowedUsers`, capabilities, `ifVersion`, `env`/`plainEnv` rules, `rowOperations`, `secretPaths`, `mayReference`, and `processes`.
- **Event flow** - `monitor.ts` checks drift, gave-up restarts, memory alarms, and health probes at startup, after writes, and every `checkEvery`.
  It caches drift per row, updates host alerts, and fires `services` trigger events.
- **State flow** - `systemd` writes INI-preserving unit and timer files plus sidecar JSON under `<configDir>/services/systemd/<name>.json`.
  It reads batch live state via `systemctl --user show`, reads bounded logs via `journalctl --user`, and appends audits to `changes.jsonl` (mode `0600`).
- **Layer responsibilities** - `packages/sdk`: #809 follow-ups · `packages/services/src/core/`: core types, schemas, policy, change log, monitor, registration, tools · `packages/services/src/systemd/`: units, sidecar, `systemctl` · root: build and lockfile.
- **Source-of-truth files** - [`code://packages/sdk/src/lists/channel.ts`](../../../../packages/sdk/src/lists/channel.ts), [`code://packages/sdk/src/types/lists.ts`](../../../../packages/sdk/src/types/lists.ts), [`code://docs/plugins/PLUGINS.md`](../../../../docs/plugins/PLUGINS.md)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - SDK #809 follow-up fixes](task-01-sdk-rowkey-followups.md) | done | - |
| [02 - Services package scaffold and kind-agnostic core](task-02-services-core.md) | done | 01 |
| [03 - Systemd user kind adapter](task-03-systemd-kind.md) | done | 02 |
| [04 - Tests, workspace wiring, and verification](task-04-tests-and-verification.md) | done | 03 |

## Risks and tradeoffs

- Running a `systemd --user` service under ahpd's OS user lets that program read `vault.json`, users token files, and the daemon connection token.
  Gate `systemd --user` create, start, and adopt behind file-only `allowedUsers` naming ahpd's own OS user, and state the risk plainly in docs and brief.
- `systemctl --user` is unavailable on macOS, Windows, and container CI runners.
  Inject a command runner interface in `systemd` so unit tests cover every systemd path deterministically on all OSes.
- Adding a new workspace package affects `pnpm install --frozen-lockfile`, `pnpm build`, `boundary.mjs`, and `sdk-range.mjs`.
  Update `pnpm-lock.yaml`, root `package.json`, and `tsconfig.json`, and run every CI check locally.

## Resume state

- **Done so far:** All four tasks built and verified; see [implemented.md](implemented.md).
- **Next action:** Wait for Softov's PR 1 review and merge before starting PR 2 (`launchd` kind).
- **Watch out for:** Keep `src/core/` free of supervisor kind names and keep `@ahpd/services` independent of `@ahpd/deploy`.

## Final verification checklist

- [x] Commit 1 lands the two #809 SDK follow-ups (`rowKey` docs and non-secret owned-create mismatch warning + test).
- [x] `@ahpd/services` core never names any kind and never imports `@ahpd/deploy` (both asserted by tests).
- [x] `systemd` kind enforces `allowedUsers` opt-in, refuses explicit `user`, adopts prefixed units via `accept`, handles `vault exec`, `daemon-reload` drift logging, bounded `journalctl`, and `unreachable` degradation.
- [x] All 10 agent tools (6 always-on, 4 `optIn: true`) relay session owner grants through `x-ahpd/invokeOperation`.
- [x] All tests, `pnpm build`, `pnpm typecheck`, `pnpm boundary`, `pnpm sdk-range`, `lint-prose.mjs`, `plans.mjs`, and `vitepress build docs` pass.
