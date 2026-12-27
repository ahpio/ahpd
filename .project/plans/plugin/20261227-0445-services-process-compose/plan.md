---
title: Opt-in process-compose service kind in @ahpd/services
domain: plugin
status: built
priority: medium
created: 2026-12-27
revalidated: 2026-12-27
requires:
  - plans/plugin/20261225-2347-deploy-plugin/plan.md
  - plans/plugin/20261226-2314-systemd-cross-user-credentials/plan.md
refs:
  - "[code://.project/briefs/the-host-keeps-a-machines-services.md#L267-L290](../../../../.project/briefs/the-host-keeps-a-machines-services.md#L267-L290) - process-compose kind brief and recorded Softov decisions"
  - "[code://packages/services/package.json#L65-L238](../../../../packages/services/package.json#L65-L238) - services manifest contracts and optionsSchema"
  - "[code://packages/services/src/plugin.ts#L120-L280](../../../../packages/services/src/plugin.ts#L120-L280) - opt-in kind registration pattern"
  - "[code://packages/services/src/launchd/index.ts#L1-L250](../../../../packages/services/src/launchd/index.ts#L1-L250) - apply-and-restart pendingApply, sidecar, and allowedUsers guard pattern"
  - "[code://packages/services/src/systemd/units.ts#L1-L210](../../../../packages/services/src/systemd/units.ts#L1-L210) - vault exec wrapper encoding and parsing helpers"
  - "[code://packages/services/src/core/register.ts#L420-L620](../../../../packages/services/src/core/register.ts#L420-L620) - inherited provenance refusal, drift accept, and operation dispatch"
  - "[code://packages/computer/package.json#L65-L75](../../../../packages/computer/package.json#L65-L75) - existing workspace yaml 2.9.0 dependency"
---

## Goal

Add an opt-in `process-compose` service kind inside `@ahpd/services` for a VPS or local machine running apps under `process-compose`.
Keep the kind small, Unix-socket-only, off by default, and aligned with the existing `launchd` `pendingApply` and `allowedUsers` safety rules.

## Reconnaissance

The files read and patterns reused are listed in `refs` above.

### Searches performed

- Verified `process-compose` version milestones: cron scheduling arrived in `v1.87.0`, `--token-file` / `PC_API_TOKEN_PATH` / `X-PC-Token-Key` in `v1.94.0`, and `v1.124.0` fixed the first `project update` after startup restarting every process.
- Verified `process-compose` Unix-socket REST endpoints: `GET /processes`, `GET /project/state` (`fileNames`), `POST /process` (`UpdateProcess` for a single process), `POST /process/start/<name>`, `PATCH /process/stop/<name>`, `POST /process/restart/<name>`, `GET /process/logs/<name>/<endOffset>/<limit>`, plus CLI `version`, `--dry-run`, and `project update`.
- Checked workspace dependencies: `packages/computer/package.json` already pins `"yaml": "2.9.0"`.
- Checked `packages/deploy/src/options.ts`: `DEFAULT_KINDS` already includes `'process-compose'`.

### Runtime path

```
x-ahpd/invokeOperation (create / configure / setCommand / apply / start / stop / restart / logs / accept)
  -> core/register.ts enforces service:* grants, remoteCommands, inherited provenance read-only, and allowedUsers guard
  -> process-compose adapter reads baseFiles (inherited) + file (owned) via comment-preserving yaml AST
  -> writes edit only to file (mode 0600, using ahpd vault exec for $secret env) and marks running rows pendingApply
  -> apply/restart updates ONLY its own row via POST /process over the Unix socket (never project update)
  -> starting a brand-new row checks GET /project/state fileNames === baseFiles + file and refuses sibling pendingApply/drift before calling project update
  -> live status, start, stop, restart, and bounded logs talk strictly over Unix socket (never TCP) with X-PC-Token-Key
```

### Gaps

- `@ahpd/services` has no `process-compose` kind, Unix-socket HTTP client, YAML reader/writer, or sidecar drift/pendingApply tracker.
- `packages/services/package.json` does not yet depend on `yaml` or declare `process-compose` in `ahpd.contracts.kinds` and `optionsSchema`.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Postpone `kubernetes` to deploy `deferred.md` until there is a real cluster to test on (building `process-compose` in its own PR) | Softov, 2026-12-27, chose "postpone kubernetes" over building kubernetes now (two-PR split was proposed in plan review) | - |
| Put `process-compose` inside `@ahpd/services`, off unless listed in `kinds`, and update the brief | Softov, 2026-12-27, chose `@ahpd/services` over a separate `@ahpd/services-process-compose` package | 02 |
| Connect strictly over Unix socket (never TCP) with optional `tokenFile` (`--token-file`), both file-only (`readOnly: true`) | Softov, 2026-12-27, chose "Unix socket only + tokenFile" over "socket or loopback port" | 01, 02 |
| Read every `-f` file (`baseFiles` + `file`), write only `file` (mode `0600`), show earlier files' rows as `inherited` naming the file to edit, and edit `file` with workspace `yaml@2.9.0` | Softov, 2026-12-27, chose "3A: single managed file + optional read-only baseFiles" over 3B (single file only) and mode `0600` over `0644` | 01, 02 |
| `editTakesEffect: "apply-and-restart"` (`pendingApply` on save, never restarting on save), core VPS fields only; defer replicas, memory polling, cron catch-up, and `extensionPrefix` | Softov, 2026-12-27, chose "4A: pendingApply + core fields only" over 4B (reload on save) and 4C (extra beorn features) | 01, 02 |
| `apply` and `restart` touch only their own row via `POST /process`; brand-new rows use `project update` only after verifying `GET /project/state` `fileNames` matches `baseFiles + file` and refusing while any other row has `pendingApply` or unaccepted drift | Softov, 2026-12-27, chose "per-row POST /process + guarded project update for brand-new rows" over `project update` on every `apply` | 01, 02 |
| Minimum `process-compose` version is `1.124.0` (`--token-file` in `1.94.0`, cron in `1.87.0`, first `project update` fix in `1.124.0`); refuse older versions by name | Softov, 2026-12-27, chose `1.124.0` over `1.103.0` | 01, 02 |
| All five `processCompose.*` options (`file`, `baseFiles`, `socket`, `tokenFile`, `binary`) are `readOnly: true` | Softov, 2026-12-27, chose `readOnly: true` for all five over `rootOnly: true` on `file`/`baseFiles` | 02 |
| Apply the same file-only `allowedUsers` opt-in guard as `launchd` and refuse explicit `user` fields by name | Softov, 2026-12-27, approved as part of the plan | 01, 02 |

## Proposed architecture

- **Options (all `readOnly: true` under `processCompose`):**
  - `file` (string, absolute path, default `<configDir>/services/process-compose.yaml`): the single YAML file `ahpd` writes (mode `0600`).
  - `baseFiles` (string[], absolute paths, default `[]`): optional read-only earlier `-f` files; their rows appear as `provenance: "inherited"` (read-only) unless overridden in `file`.
  - `socket` (string, absolute path): Unix domain socket path for the running supervisor.
    URLs (`http://`, `https://`, `tcp://`) and relative paths are refused at load.
  - `tokenFile` (string, optional absolute path): file holding the `--token-file` secret (trimmed, >= 20 chars).
    Sent as `X-PC-Token-Key` over Unix-socket HTTP and passed via `--token-file` to `project update`.
  - `binary` (string, optional absolute path, default `"process-compose"` on `PATH`): executable invoked with `shell: false` for `version`, `--dry-run`, and `project update`.
- **Minimum version (`>= 1.124.0`) and `fileNames` checks:**
  - `checkSupervisor()` runs `<binary> version`, parses semver, and compares against `1.124.0`.
  - Older versions return `{ reachable: true, version, watchOnly: true, reason }` naming `1.124.0`, refusing all writes and lifecycle verbs.
  - It checks Unix socket reachability (`GET /processes`), validates `tokenFile` if configured, and compares `GET /project/state` `fileNames` against resolved `[...baseFiles, file]`.
  - A `fileNames` mismatch makes the kind `watchOnly` naming expected vs active files.
  - It also validates configured files with `<binary> --dry-run` (turning invalid layouts into `watchOnly`).
- **Capabilities and supported fields (`PROCESS_COMPOSE_CAPABILITIES`):**
  - `verbs: ['restart', 'apply']`, `editTakesEffect: 'apply-and-restart'`, `execModes: ['argv', 'shell']`, `supportsUser: false`, `dependsOnConditions: ['started', 'ready', 'completed']`, `supportsSchedule: true`, `supportsMemory: false`, `supportsLogs: true`, `supportsBoot: false`, `supportsSecrets: true`, `minVersion: '1.124.0'`.
  - Supported process fields: `exec` (`argv` or `shell`, wrapped with `ahpd vault exec` for `$secret` env), `cwd` (`working_dir`), `plainEnv` (`environment`), and `env`.
  - Supported lifecycle fields: `restart` (`availability`), `dependsOn` (`process_started`, `process_healthy`, `process_completed`), `health` (`readiness_probe`, `liveness_probe`), `stop` (`shutdown`), and `schedule.cron`/`timezone`.
  - Supported metadata fields: `actions`, `settings` (`env` or `file`), `deploy`, `owner`, and `source` (stored in `x-ahpd-*` or sidecar).
  - Unsupported fields refused by name: `user`, `boot`, `memory`, `reload`, `type: 'notify'`, `health.startup`, `schedule.interval`, and `schedule.runOnStart`.
- **YAML editing and drift (`yaml@2.9.0`):**
  - Parse `file` with `parseDocument` so comments, formatting, and untouched keys survive edits.
  - Write `file` atomically with mode `0600`.
  - Track sidecar JSON in `<configDir>/services/process-compose/<name>.json` storing `acceptedRevision`, `appliedRevision`, parsed snapshot, and metadata.
  - Classify on-disk edits in `file` as `service:command` vs `service:configure` drift.
    Unadopted rows in `file` appear as `provenance: 'owned'` and drifted, and are adopted via `accept`.
  - Rows appearing only in `baseFiles` have `provenance: 'inherited'` naming the exact base file to edit, and refuse mutations.
- **Per-row `POST /process` and guarded `project update`:**
  - Saving writes `file` (`0600`), validates via round-trip and `--dry-run`, and keeps `appliedRevision` on running rows so `pendingApply: true` is shown without interrupting them.
  - `apply` (offered only on loaded/running rows) sends `POST /process` with the saved `ProcessConfig` for that single row only, updating its `appliedRevision`.
  - `restart` sends `POST /process` first if the row is `pendingApply` (touching only that row), then sends `POST /process/restart/<name>`.
  - `start` checks if the row is already registered in live `GET /processes`.
    For a brand-new row (absent from `GET /processes`), it verifies `GET /project/state` `fileNames` matches resolved `[...baseFiles, file]`.
    On mismatch it marks `watchOnly` and refuses.
    It also refuses while any other row in `file` has `pendingApply` or unaccepted drift, naming those rows, before calling `project update`.
    If the row is already registered and `pendingApply`, it calls `POST /process` for that row only, then calls `POST /process/start/<name>`.
  - `stop` calls `PATCH /process/stop/<name>` (allowed even before `allowedUsers` opt-in).
  - `logs` calls `GET /process/logs/<name>/0/<lines>` over the Unix socket (capped at 1000 lines).
- **Source-of-truth files:** [`code://packages/services/package.json`](../../../../packages/services/package.json), [`code://packages/services/src/plugin.ts`](../../../../packages/services/src/plugin.ts), [`code://packages/services/src/launchd/index.ts`](../../../../packages/services/src/launchd/index.ts), and [`code://packages/services/src/core/register.ts`](../../../../packages/services/src/core/register.ts).

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - Process-compose YAML mapping, Unix-socket client, and sidecar drift](task-01-yaml-client-and-sidecar.md) | done | - |
| [02 - Process-compose kind adapter, registration, docs, and tests](task-02-kind-registration-docs-and-tests.md) | done | 01 |

## Risks and tradeoffs

- **`project update` deletes processes missing from `-f` files** - Checking `GET /project/state` `fileNames` before every `project update` prevents stopping processes from untracked files.
  Mismatch sets the kind `watchOnly` and refuses by name.
- **Sibling `pendingApply` or drift during brand-new row registration** - `project update` would apply sibling edits in `file`.
  Brand-new row registration therefore refuses while any other row has `pendingApply` or unaccepted drift.
- **Unix socket permissions and `tokenFile` hygiene** - A world-writable Unix socket lets any local user control processes.
  Docs recommend a mode `0600` socket plus `--token-file` (mode `0600`, >= 20 chars) and never exposing TCP.
- **Token secrecy** - The token from `tokenFile` travels only in the `X-PC-Token-Key` header over the Unix socket.
  CLI calls pass `--token-file <path>`, never the token value in argv, and error logs scrub it.
- **Same OS user as `ahpd`** - Processes run as `ahpd`'s OS user, just like `systemd --user` and `launchd`.
  The file-only `allowedUsers` opt-in is enforced before `create`, `start`, `adopt`, `apply`, or `actions`.

## Resume state

- **Done so far:** Tasks 01 and 02 implemented and verified locally; see [implemented.md](implemented.md).
- **Next action:** Wait for PR CI and review.
- **Watch out for:** Never add TCP transport, refuse `< 1.124.0`, use per-row `POST /process`, guard `project update`, and write YAML `0600`.

## Final verification checklist

- [x] `process-compose` is off unless named in `kinds`, leaving `systemd`, `systemd-system`, and `launchd` unchanged.
- [x] All five `processCompose.*` options (`file`, `baseFiles`, `socket`, `tokenFile`, `binary`) are `readOnly: true`, Unix socket only (TCP refused), YAML written mode `0600`.
- [x] Versions older than `1.124.0` are refused by name (`watchOnly`), and `--dry-run` validates files at startup and writes.
- [x] `apply` and `restart` use per-row `POST /process`; brand-new `project update` checks `fileNames` and blocks on sibling `pendingApply` or drift.
- [x] `baseFiles` rows are `inherited` (read-only naming their file), edits write only `file` preserving YAML comments, and save marks running rows `pendingApply` without interrupting them.
- [x] `allowedUsers` opt-in guard, `user` refusal, `remoteCommands: false` + `accept`, `ahpd vault exec` secrets, and `@ahpd/deploy` compatibility are verified by tests.
- [x] Build, typecheck, boundary/sdk-range/i18n checks, unit/integration tests, teardown check, and 18/18 CI checks pass.
