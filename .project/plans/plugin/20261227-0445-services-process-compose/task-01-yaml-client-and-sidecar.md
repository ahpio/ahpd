---
title: Process-compose YAML mapping, Unix-socket client, and sidecar drift
status: done
depends: []
layer: "packages/services"
refs:
  - "[code://packages/services/src/launchd/plist.ts](../../../../packages/services/src/launchd/plist.ts) - neutral record to supervisor format mapping and unsupported field checks"
  - "[code://packages/services/src/launchd/sidecar.ts](../../../../packages/services/src/launchd/sidecar.ts) - sidecar revision, appliedRevision, and drift classification"
  - "[code://packages/services/src/systemd/units.ts#L1-L210](../../../../packages/services/src/systemd/units.ts#L1-L210) - shell-safe quoting and vault exec wrapper helpers"
  - "[code://packages/computer/package.json#L65-L75](../../../../packages/computer/package.json#L65-L75) - workspace yaml 2.9.0 dependency"
---

## Objective

Build the `process-compose` YAML mapper, sidecar drift/pendingApply store, and Unix-socket-only client (with `--token-file` auth, `POST /process`, `GET /project/state`, and `>= 1.124.0` version enforcement).

## Files

- `UPDATE: packages/services/package.json` - add `"yaml": "2.9.0"` dependency, add `"process-compose"` to `ahpd.contracts.kinds`, and add file-only `processCompose` options (`socket`, `tokenFile`, `file`, `baseFiles`, `binary`, all `readOnly: true`).
- `CREATE: packages/services/src/process-compose/yaml.ts` - comment-preserving `yaml` AST reader/writer mapping `ServiceRecord` fields (`exec`, `cwd`, `plainEnv`, `env` via `ahpd vault exec`, `restart`, `dependsOn`, `health` readiness/liveness, `stop`, `schedule.cron`/`timezone`) and refusing unsupported fields by name.
- `CREATE: packages/services/src/process-compose/client.ts` - Unix-socket-only `node:http` client (`GET /processes`, `GET /project/state`, `POST /process`, `POST /process/start/<name>`, `PATCH /process/stop/<name>`, `POST /process/restart/<name>`, `GET /process/logs/<name>/0/<lines>`) with `X-PC-Token-Key` from `tokenFile` plus shell-free CLI helpers (`version >= 1.124.0`, `--dry-run`, `project update`).
- `CREATE: packages/services/src/process-compose/sidecar.ts` - sidecar persistence (`acceptedRevision`, `appliedRevision`, parsed entry, record metadata) and field-level drift classification (`service:command` vs `service:configure`).

## Steps

1. Add `"yaml": "2.9.0"`, the `"process-compose"` kind contract, and file-only `processCompose` options in `packages/services/package.json`.
2. Implement `packages/services/src/process-compose/yaml.ts` for comment-preserving YAML reads/writes, `vault exec` wrapping, and unsupported field refusals.
3. Implement `packages/services/src/process-compose/client.ts` for Unix-socket HTTP calls (`POST /process`, `GET /project/state`), `tokenFile` auth, and version `>= 1.124.0`.
4. Implement `packages/services/src/process-compose/sidecar.ts` to store accepted/applied revisions and classify YAML drift.

## Validation

- Run `./node_modules/.bin/tsc -p packages/services` and confirm 0 errors.
