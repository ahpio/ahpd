---
title: Strict allowedUsers policy, User and LoadCredential unit support, and root helper
status: done
depends: []
layer: "packages/services"
refs:
  - "[code://packages/services/src/core/policy.ts#L285-L320](../../../../packages/services/src/core/policy.ts#L285-L320) - validateCapabilities user and allowedUsers check"
  - "[code://packages/services/src/systemd/units.ts#L170-L530](../../../../packages/services/src/systemd/units.ts#L170-L530) - unit parser and renderer"
  - "[code://packages/services/src/systemd/sidecar.ts#L50-L142](../../../../packages/services/src/systemd/sidecar.ts#L50-L142) - drift classification"
---

## Objective

Fix the `allowedUsers` gap in `policy.ts`, add `User=` and `LoadCredential=` support to systemd unit parsing/rendering/drift, and build the narrow root-owned helper for `sudo -n`.

## Files

- `UPDATE: packages/services/src/core/policy.ts` - enforce strict POSIX username, unconditionally refuse `root`, and require `options.allowedUsers.includes(record.user)` for every OS user across all kinds.
- `UPDATE: packages/services/src/systemd/units.ts` - support system-scope rendering (`User=`, `WantedBy=multi-user.target`, direct `ExecStart=`, `LoadCredential=<VAR>:<credDir>/<name>/<VAR>`) and parsing (`user`, `credentials`) without altering default user-unit behaviour.
- `UPDATE: packages/services/src/systemd/sidecar.ts` - classify `User=` and `LoadCredential=` drift (`User=` and added credentials require `service:command`).
- `CREATE: packages/services/bin/ahpd-systemd-helper.cjs` - single self-contained root-owned helper (`#!/usr/bin/node`, `node:` built-ins only) enforcing root-only ownership/mode on script, `process.execPath`, policy file, and ancestors, refusing `NODE_OPTIONS`/`NODE_PATH`, validating units/`User=`/`LoadCredential=` paths, writing `0600` credentials via stdin, and running prefix-scoped `systemctl`.

## Steps

1. Fix `validateCapabilities` in `packages/services/src/core/policy.ts` to validate strict POSIX usernames, always refuse `root`, and require `allowedUsers` for every OS user.
2. Extend `packages/services/src/systemd/units.ts` with optional system-mode rendering and parsing for `User=`, `LoadCredential=`, and `WantedBy=multi-user.target`, leaving user-unit rendering unchanged.
3. Update `classifyUnitDrift` in `packages/services/src/systemd/sidecar.ts` to classify `User=` and `LoadCredential=` drift cleanly.
4. Implement `packages/services/bin/ahpd-systemd-helper.cjs` with startup root-only checks, policy validation, stdin credential writes, and prefix-scoped `systemctl`.

## Validation

- Run `./node_modules/.bin/tsc -p packages/services` and confirm 0 errors.
