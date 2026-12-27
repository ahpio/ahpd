---
title: Cross-user systemd units and LoadCredential secret delivery - implemented
date: 2026-12-26
refs:
  - "[code://packages/services/src/core/policy.ts](../../../../packages/services/src/core/policy.ts) - strict allowedUsers and POSIX username checks"
  - "[code://packages/services/src/systemd/units.ts](../../../../packages/services/src/systemd/units.ts) - system-scope User= and LoadCredential= rendering and parsing"
  - "[code://packages/services/src/systemd/sidecar.ts](../../../../packages/services/src/systemd/sidecar.ts) - User= and LoadCredential= drift classification"
  - "[code://packages/services/bin/ahpd-systemd-helper.cjs](../../../../packages/services/bin/ahpd-systemd-helper.cjs) - standalone root helper with startup ownership and env checks"
  - "[code://packages/services/src/systemd/system.ts](../../../../packages/services/src/systemd/system.ts) - opt-in systemd-system kind adapter"
  - "[code://packages/services/src/systemd/systemctl.ts](../../../../packages/services/src/systemd/systemctl.ts) - system-scope systemctl show and journalctl log reader"
  - "[code://packages/services/src/plugin.ts](../../../../packages/services/src/plugin.ts) - opt-in systemd-system kind registration"
  - "[code://packages/services/package.json](../../../../packages/services/package.json) - systemd-system contract, helper bin entry, and readOnly systemdSystem options"
  - "[code://packages/services/README.md](../../../../packages/services/README.md) - VPS helper installation, LoadCredential, and journalctl group guidance"
  - "[code://packages/deploy/README.md](../../../../packages/deploy/README.md) - adding systemd-system to deploy kinds"
  - "[code://packages/services/test/services-systemd-system.test.ts](../../../../packages/services/test/services-systemd-system.test.ts) - helper, policy, and end-to-end systemd-system tests"
---

`@ahpd/services` now includes an opt-in `systemd-system` kind for Linux VPS hosts running apps as dedicated non-root OS users.
Secrets reach each service through plain `LoadCredential=` files in a root-only folder, written over `stdin` by a standalone root helper.
The existing `systemd` (`--user`) kind remains the Linux default and stays untouched.

## What was built

- [`code://packages/services/src/core/policy.ts`](../../../../packages/services/src/core/policy.ts) - enforces strict lowercase POSIX usernames, always refuses `root`, and requires `allowedUsers` for every OS user across all kinds.
- [`code://packages/services/src/systemd/units.ts`](../../../../packages/services/src/systemd/units.ts) - adds system-scope rendering (`User=`, `WantedBy=multi-user.target`, direct `ExecStart=`, `LoadCredential=`) and parsing while leaving user units unchanged.
- [`code://packages/services/src/systemd/sidecar.ts`](../../../../packages/services/src/systemd/sidecar.ts) - classifies `User=` and `LoadCredential=` edits as drift requiring `service:command`.
- [`code://packages/services/bin/ahpd-systemd-helper.cjs`](../../../../packages/services/bin/ahpd-systemd-helper.cjs) - standalone root helper (`#!/usr/bin/node`, `node:` built-ins only) enforcing root-only paths, directive allowlists, symlink checks, fixed child `PATH`, and `stdin` credential writes.
- [`code://packages/services/src/systemd/system.ts`](../../../../packages/services/src/systemd/system.ts) - `systemd-system` adapter requiring `user`, refusing `exec` actions, `health.exec`, and `settings.deliver.file`, and syncing credentials via `host.secret` and helper `stdin`.
- [`code://packages/services/src/systemd/systemctl.ts`](../../../../packages/services/src/systemd/systemctl.ts) - adds `stdin` support to `RunCommand`, direct `systemctl show`, and `journalctl -u` with clear `systemd-journal`/`adm` permission errors.
- [`code://packages/services/src/plugin.ts`](../../../../packages/services/src/plugin.ts) and [`code://packages/services/package.json`](../../../../packages/services/package.json) - registers `systemd-system` only when listed in `kinds` and marks all `systemdSystem` path/prefix options `readOnly: true`.
- [`code://packages/services/README.md`](../../../../packages/services/README.md) and [`code://packages/deploy/README.md`](../../../../packages/deploy/README.md) - documents helper setup, sudoers, `$CREDENTIALS_DIRECTORY/<VAR>`, `systemd-journal` security warning, and deploy `kinds` setup.

## Verified

- `pnpm build` and `./node_modules/.bin/tsc -p tsconfig.json --noEmit` pass with zero errors.
- `node scripts/boundary.mjs`, `node scripts/sdk-range.mjs`, and `node tools/i18n-check.mjs` pass.
- `packages/services/test` (4 files, 33 tests), `packages/deploy/test` (4 files, 25 tests), and `packages/sdk/test/teardown-check.test.ts` (1 test) all pass.

## Departures from the plan

- None.

## Left for later

- Encrypted credentials (`LoadCredentialEncrypted=`), controlling existing distro units (`nginx`, `postgres`), and root-helper execution of `exec` actions - see [deferred.md](deferred.md).
