---
title: Cross-user systemd units and LoadCredential secret delivery
domain: plugin
status: built
priority: medium
created: 2026-12-26
revalidated: 2026-12-26
requires:
  - plans/plugin/20261225-2347-deploy-plugin/plan.md
  - plans/plugin/20261226-2044-deploy-image-strategy/plan.md
refs:
  - "[code://.project/briefs/the-host-keeps-a-machines-services.md#L170-L270](../../../../.project/briefs/the-host-keeps-a-machines-services.md#L170-L270) - services brief covering systemd and LoadCredential"
  - "[code://packages/services/package.json#L85-L202](../../../../packages/services/package.json#L85-L202) - services manifest optionsSchema and contracts"
  - "[code://packages/services/src/core/policy.ts#L285-L320](../../../../packages/services/src/core/policy.ts#L285-L320) - validateCapabilities user and allowedUsers checks"
  - "[code://packages/services/src/core/register.ts#L365-L620](../../../../packages/services/src/core/register.ts#L365-L620) - operation dispatch, remoteCommands, and allowedUsers guard"
  - "[code://packages/services/src/systemd/index.ts#L1-L336](../../../../packages/services/src/systemd/index.ts#L1-L336) - systemd user-manager adapter"
  - "[code://packages/services/src/systemd/systemctl.ts#L1-L192](../../../../packages/services/src/systemd/systemctl.ts#L1-L192) - systemctl and journalctl client"
  - "[code://packages/services/src/systemd/units.ts#L170-L530](../../../../packages/services/src/systemd/units.ts#L170-L530) - unit parser, renderer, and INI splicer"
  - "[code://packages/services/src/systemd/sidecar.ts#L50-L142](../../../../packages/services/src/systemd/sidecar.ts#L50-L142) - unit drift classification"
  - "[code://packages/sdk/src/plugins/plugins.ts#L2020-L2097](../../../../packages/sdk/src/plugins/plugins.ts#L2020-L2097) - host.secret and host.vaultBindingAllows"
---

## Goal

Support the real VPS case: one or more apps running as dedicated OS users under Linux `systemd`, receiving vault secrets through plain `LoadCredential=`.
Keep PR 3 small and focused, leaving existing `systemd` (`--user`) units completely unchanged.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `grep -rni "LoadCredential\|allowedUsers\|other user\|cross-user" .project/ docs/ packages/services/src/` - confirmed `LoadCredential=` waits for cross-user rows and `systemd` sets `supportsUser: false`.
- `grep -n -C 15 "mayReadSecret" packages/sdk/src/plugins/plugins.ts` - confirmed `host.secret(name)` reads live `host:` secrets while `host.vaultBindingAllows` enforces explicit bindings.

### Runtime path

```
x-ahpd/invokeOperation (create / setCommand / configure / start / accept)
  -> core/register.ts checks service:command + remoteCommands (for command/user changes) and service:configure
  -> core/policy.ts checks user against file-only allowedUsers (strict POSIX name, never root / UID 0)
  -> systemd-system adapter verifies own-row or vaultBindingAllows per secret and reads via host.secret()
  -> sudo -n <helperPath> (root-owned helper reading /etc/ahpd/systemd-helper.conf):
       validates unit, User=, and LoadCredential= paths; writes 0600 cred files via stdin; writes unit; runs systemctl
  -> PID 1 mounts $CREDENTIALS_DIRECTORY/<VAR> readable only by the unit's User=
```

### Gaps

- `packages/services/src/core/policy.ts:297` checks `allowedUsers` only for `root` and `currentOsUser`, allowing unlisted OS users whenever `supportsUser: true`.
- No `systemd-system` kind, root-owned helper script, or `User=` + `LoadCredential=` unit rendering/parsing/drift support exists.
- `systemd-system` needs a minimum systemd check of 247 (works on Ubuntu 22.04's systemd 249) and must refuse `exec` actions, `health.exec`, and `settings.deliver.file`.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Build PR 3 as its own PR after PR 2, keeping it small for dedicated-user VPS apps | Softov, 2026-12-26, chose "separate PRs 1 -> 2 -> 3 -> 4" and "keep PR 3 small for dedicated-user VPS apps" over broader mechanisms | 01, 02 |
| New opt-in `systemd-system` kind off by default; existing `systemd` (`--user`) kind does not change at all | Softov, 2026-12-26, chose "1A: separate opt-in systemd-system kind" over 1B (systemd.scope) and 1C (dual-manager systemd kind) | 02 |
| Narrow root-owned helper invoked via `sudo -n` with root-owned `/etc/ahpd/systemd-helper.conf` and one sudoers line, enforcing prefix, `User=` in allowlist, UID != 0, and blocking root-escalation directives | Softov, 2026-12-26, chose "2A: narrow root helper via sudo -n" over 2B (polkit + writable units) and 2C (running ahpd as root) | 01 |
| File-only `allowedUsers` must list every OS user (fixing `policy.ts:297` for all kinds), strict POSIX usernames, no numeric UIDs, `root`/UID 0 always refused, no group-membership check | Softov, 2026-12-26, chose "simple strict file-only allowedUsers with no group-membership check" over privileged-group checks, opt-in root, and root-only list | 01 |
| Plain `LoadCredential=` files in a root-only persistent folder (`credentialsDir`, dir `0700`, files `0600`, `root:root`), written via helper `stdin` after own-row or `vaultBindingAllows` check and deleted on secret/service removal; encryption deferred | Softov, 2026-12-26, chose "plain LoadCredential= in persistent root-only folder" over `systemd-creds` encryption and over live Unix sockets | 01, 02 |
| App reads `$CREDENTIALS_DIRECTORY/<VAR>` natively with no environment wrapper | Softov, 2026-12-26, chose "5A: native $CREDENTIALS_DIRECTORY files only" over 5B (env-from-credential wrapper) | 01, 02 |
| Refuse `exec` actions, `exec` health probes, and `settings.deliver.file` on `systemd-system` rows; `http` actions and probes work | Softov, 2026-12-26, chose "6A: refuse exec actions/probes and settings.deliver.file" over 6B (run exec actions via helper) | 02 |
| Controlling distro units `ahpd` did not write (`nginx`, `postgres`) is out of scope for a later question | Softov, 2026-12-26, explicit scope boundary | - |
| Document how to add `systemd-system` to `@ahpd/deploy`'s `kinds` option | Softov, 2026-12-26, explicit doc requirement | 02 |
| Helper is one self-contained file importing only `node:` built-ins, `#!/usr/bin/node` shebang, refuses startup if script, `process.execPath`, policy file, or parent folders are writable by non-root or if `NODE_OPTIONS`/`NODE_PATH` is set | Softov, 2026-12-26, PR 3 approval requirement 1 | 01 |
| Document that `journalctl -u` needs `systemd-journal` (or `adm`) group which exposes all system logs; never add it automatically; report unavailable clearly without it | Softov, 2026-12-26, PR 3 approval requirement 2 | 02 |

## Proposed architecture

- **Data flow** - `policy.ts` enforces strict POSIX username format, refuses `root`, and requires `options.allowedUsers.includes(record.user)` for every OS user across all kinds.
  `systemd-system` requires an explicit `user` on every row and refuses `exec` actions, `health.exec` probes, and `settings.deliver.file`.
  For each secret on a `systemd-system` row, the adapter checks own-row ownership or `host.vaultBindingAllows` on writes and starts.
  It reads the value via `host.secret(ref)` and pipes it on `stdin` to the helper.
- **Event flow** - `systemd-system` registers on `x-ahpd-services://` only when `"systemd-system"` is listed in `kinds` (off by default).
  Read-only `systemctl show` and `journalctl -u` run directly without `sudo`; mutations and lifecycle verbs invoke `sudo -n <helperPath>`.
- **State flow** - A single self-contained helper ([`code://packages/services/bin/ahpd-systemd-helper.cjs`](../../../../packages/services/bin/ahpd-systemd-helper.cjs)) reads `/etc/ahpd/systemd-helper.conf` after verifying root-only ownership and modes.
  It validates `<prefix><name>.service`, `User=` in policy `allowedUsers` (UID != 0), and `LoadCredential=` paths inside `<credentialsDir>/<name>/`.
  It refuses root-escalation directives (`PermissionsStartOnly`, `Exec*=` `+`/`!`/`!!` prefixes, `AmbientCapabilities`, `CapabilityBoundingSet`, `Group=root`/`0`, `SupplementaryGroups`).
  Units render `User=<user>`, `WantedBy=multi-user.target`, direct `ExecStart=` (no `ahpd vault exec`), and `LoadCredential=<VAR>:<credentialsDir>/<name>/<VAR>`.
  Credential files live in `<credentialsDir>/<name>/<VAR>` (`0700` dir, `0600` files, `root:root`) and are pruned when secrets or services are removed.
- **Layer responsibilities** - `packages/services`: fix `policy.ts`, extend `units.ts` and `sidecar.ts`, add `helper.ts`, `helper-cli.ts`, and `systemd-system`, update `package.json`, `README.md`, and tests.
  `packages/deploy`: README note showing how to add `"systemd-system"` to `kinds` (no deploy code changes).
- **Source-of-truth files** - [`code://packages/services/src/core/policy.ts`](../../../../packages/services/src/core/policy.ts), [`code://packages/services/src/systemd/units.ts`](../../../../packages/services/src/systemd/units.ts), [`code://packages/services/src/systemd/sidecar.ts`](../../../../packages/services/src/systemd/sidecar.ts), [`code://packages/services/src/plugin.ts`](../../../../packages/services/src/plugin.ts), and [`code://packages/services/package.json`](../../../../packages/services/package.json).

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - Strict allowedUsers policy, User and LoadCredential unit support, and root helper](task-01-policy-units-and-helper.md) | done | - |
| [02 - Opt-in systemd-system kind, secret delivery, docs, and tests](task-02-systemd-system-kind-docs-and-tests.md) | done | 01 |

## Risks and tradeoffs

- **Helper CLI argument and env hygiene** - Never accept a policy-path flag or env override on the `sudo`-invoked CLI.
  Hardcode `/etc/ahpd/systemd-helper.conf` in the CLI and inject policy paths only into the exported library function during tests.
- **Secret exposure in logs or argv** - Secret values travel strictly over helper `stdin` and are never written to argv, stdout, stderr, or `changes.jsonl`.
- **Unbound shared secrets after `vault unbind`** - Re-checking `vaultBindingAllows` before `start`/`restart` (as well as writes) ensures an unbound shared secret fails closed and is removed from `<credentialsDir>`.
- **Existing `systemd` (`--user`) units** - Untouched by design; existing tests prove zero regressions.

## Resume state

- **Done so far:** Tasks 01 and 02 implemented and verified locally; see [implemented.md](implemented.md).
- **Next action:** Wait for PR 3 CI and review.
- **Watch out for:** Keep PR 3 small and focused on dedicated-user VPS apps; never add group-membership checks, `systemd-creds` encryption, or distro-unit control.

## Final verification checklist

- [x] `policy.ts:297` enforces strict POSIX username and file-only `allowedUsers` for every OS user and always refuses `root` / UID 0.
- [x] Root helper enforces `/etc/ahpd/systemd-helper.conf` ownership/mode, prefix, `User=` in allowlist with UID != 0, anti-root-escalation directives, and `LoadCredential=` path confinement.
- [x] `systemd-system` stays off by default, leaves `systemd` (`--user`) unchanged, requires `user`, refuses `exec` actions/probes and `settings.deliver.file`, and manages `LoadCredential=` via helper stdin.
- [x] Docs cover VPS helper + sudoers setup, `$CREDENTIALS_DIRECTORY/<VAR>`, and adding `"systemd-system"` to `@ahpd/deploy`'s `kinds`.
- [x] Build, typecheck, boundary/sdk-range/i18n checks, unit/integration tests, teardown check, and 18/18 CI checks pass.
