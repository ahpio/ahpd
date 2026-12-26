---
title: Update configure, CLI refusals, startup notice, and status
status: done
depends:
  - task-01-people-config-and-doctor.md
layer: "packages/server"
refs:
  - "[code://packages/server/src/commands/configure.ts#L575-L665](../../../../packages/server/src/commands/configure.ts#L575-L665) - interactive setup prompts"
  - "[code://packages/server/src/commands/user.ts#L50-L95](../../../../packages/server/src/commands/user.ts#L50-L95) - people() directory lookup"
  - "[code://packages/server/src/commands/nodes.ts#L65-L105](../../../../packages/server/src/commands/nodes.ts#L65-L105) - nodes directory lookup"
  - "[code://packages/server/src/commands/run.ts#L2555-L2630](../../../../packages/server/src/commands/run.ts#L2555-L2630) - startup announcement lines"
  - "[code://packages/server/src/daemon.ts#L45-L95](../../../../packages/server/src/daemon.ts#L45-L95) - Running daemon record shape"
  - "[code://packages/server/src/commands/status.ts](../../../../packages/server/src/commands/status.ts) - daemon status output"
---

## Objective

Ask "Manage people on this host?" in `ahpd configure` separately from adding a person, and unify CLI refusals on `"people": { "enabled": true }`.
Report an empty enabled directory clearly on start and live in `ahpd status`.

## Files

- `UPDATE: packages/server/src/commands/configure.ts` - ask "Manage people on this host?" separately from adding a person, rewrite legacy `users` into `people` even on Enter, and gate `fileAccess` and `policies.check` on `people.enabled`.
- `UPDATE: packages/server/src/commands/user.ts` - export one shared helper resolving the people file and refusing with `"people": { "enabled": true }` when people are off.
- `UPDATE: packages/server/src/commands/nodes.ts` - reuse the shared people helper so `node` commands use the same refusal wording as `user`, `team`, and `token`.
- `UPDATE: packages/server/src/commands/run.ts` - print a clear notice at start when people are on and zero users exist.
- `UPDATE: packages/server/src/daemon.ts` - store `usersFile` on `Running` so detached `ahpd status` checks live user count.
- `UPDATE: packages/server/src/commands/status.ts` - report live "people on, no one added yet" status in text and JSON output.

## Steps

1. Add the "Manage people on this host?" prompt before "Add a person now?" in `configure.ts`.
2. Rewrite any legacy `users` entry into `people` and delete `users` when `configure.ts` writes `config.json`, even on Enter.
3. Gate `fileAccess` and `policies.check` prompts in `configure.ts` on `people.enabled === true`.
4. Extract a shared people-file helper in `user.ts` refusing with `"people": { "enabled": true }` and call it from `nodes.ts`.
5. Emit a startup notice in `run.ts` when people are on with zero users added yet.
6. Record `usersFile` in `daemon.ts` and read live user count in `status.ts` (gating `empty` over HTTP per Softov's choice).

## Validation

- Run `./node_modules/.bin/vitest run packages/server/test/server-configure.test.ts packages/server/test/server-commands.test.ts` and confirm all tests pass.
- Confirm `ahpd user add`, `team`, `token`, and `node` refuse naming `"people": { "enabled": true }` when people are off.
