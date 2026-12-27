---
title: Opt-in systemd-system kind, secret delivery, docs, and tests
status: done
depends:
  - task-01-policy-units-and-helper.md
layer: "packages/services, packages/deploy"
refs:
  - "[code://packages/services/package.json#L65-L202](../../../../packages/services/package.json#L65-L202) - contracts and optionsSchema"
  - "[code://packages/services/src/plugin.ts#L120-L240](../../../../packages/services/src/plugin.ts#L120-L240) - kind registration and options"
  - "[code://packages/services/src/systemd/index.ts#L1-L336](../../../../packages/services/src/systemd/index.ts#L1-L336) - systemd user adapter pattern"
  - "[code://packages/services/src/systemd/systemctl.ts#L1-L192](../../../../packages/services/src/systemd/systemctl.ts#L1-L192) - systemctl show and journalctl client"
  - "[code://packages/services/README.md](../../../../packages/services/README.md) - services setup documentation"
---

## Objective

Register the opt-in `systemd-system` kind (off by default), wire `LoadCredential=` secret synchronization via `host.secret` and `sudo -n` helper, update docs, and add thorough tests.

## Files

- `UPDATE: packages/services/package.json` - add `"systemd-system"` to `ahpd.contracts.kinds`, add `bin` entry for the helper CLI, and add file-only `systemdSystem` options (`unitDir`, `credentialsDir`, `prefix`, `helperPath`, all `readOnly: true`).
- `CREATE: packages/services/src/systemd/system.ts` - `systemd-system` adapter (`supportsUser: true`, min systemd 247, requires explicit `user`, refuses `exec` actions/`health.exec`/`settings.deliver.file`, verifies `vaultBindingAllows` + reads `host.secret` + syncs via helper stdin, runs `systemctl show`/`journalctl` directly without `sudo`, and calls `sudo -n <helperPath>` for mutations and verbs).
- `UPDATE: packages/services/src/plugin.ts` - register `systemd-system` only when explicitly included in `options.kinds`, keeping default Linux kinds as `['systemd']` and existing `systemd` (`--user`) untouched.
- `UPDATE: packages/services/src/index.ts` - export `createSystemdSystemKind` and helper entrypoints.
- `UPDATE: packages/services/README.md` - document VPS setup for `systemd-system` (helper install, `/etc/ahpd/systemd-helper.conf`, sudoers line, `$CREDENTIALS_DIRECTORY/<VAR>`, and adding `"systemd-system"` to `@ahpd/deploy`'s `kinds`).
- `UPDATE: packages/deploy/README.md` - note adding `"systemd-system"` to `kinds` when deploying to `systemd-system` rows.
- `CREATE: packages/services/test/services-systemd-system.test.ts` - test strict `allowedUsers` fix, helper anti-escalation and policy checks, `User=`/`LoadCredential=` render/parse/drift, stdin-only secret sync and `vaultBindingAllows` re-check, cleanup on secret/service removal, refusal of `exec` actions/`health.exec`/`settings.deliver.file`, `remoteCommands: false` + `accept`, and zero regressions on `systemd` (`--user`).

## Steps

1. Update `packages/services/package.json` with `"systemd-system"` contract, helper bin entry, and file-only `systemdSystem` options.
2. Implement `packages/services/src/systemd/system.ts` with `supportsUser: true`, systemd 247 check, refusals, helper stdin secret sync, and direct read-only queries.
3. Wire opt-in `systemd-system` registration in `packages/services/src/plugin.ts` and exports in `packages/services/src/index.ts`.
4. Update `packages/services/README.md` and `packages/deploy/README.md` with VPS setup, `$CREDENTIALS_DIRECTORY/<VAR>`, and adding `"systemd-system"` to deploy's `kinds`.
5. Write tests in `packages/services/test/services-systemd-system.test.ts` using `clearFolder` and mock runners covering every access boundary and lifecycle path.

## Validation

- Run `pnpm build`, `./node_modules/.bin/tsc -p tsconfig.json --noEmit`, `node scripts/boundary.mjs`, `node scripts/sdk-range.mjs`, and `node tools/i18n-check.mjs`.
- Run `./node_modules/.bin/vitest run packages/services/test packages/deploy/test packages/sdk/test/teardown-check.test.ts` and confirm all tests pass.
