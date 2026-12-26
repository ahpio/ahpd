---
title: The people directory switch - implemented
date: 2026-12-26
refs:
  - "[code://packages/server/src/config.ts](../../../../packages/server/src/config.ts)"
  - "[code://packages/server/src/commands/options.ts](../../../../packages/server/src/commands/options.ts)"
  - "[code://packages/server/src/rootconfig.ts](../../../../packages/server/src/rootconfig.ts)"
  - "[code://packages/server/src/commands/configure.ts](../../../../packages/server/src/commands/configure.ts)"
  - "[code://packages/server/src/commands/user.ts](../../../../packages/server/src/commands/user.ts)"
  - "[code://packages/server/src/commands/nodes.ts](../../../../packages/server/src/commands/nodes.ts)"
  - "[code://packages/server/src/commands/run.ts](../../../../packages/server/src/commands/run.ts)"
  - "[code://packages/server/src/daemon.ts](../../../../packages/server/src/daemon.ts)"
  - "[code://packages/server/src/commands/status.ts](../../../../packages/server/src/commands/status.ts)"
  - "[code://packages/sdk/src/types/users.ts](../../../../packages/sdk/src/types/users.ts)"
  - "[code://packages/sdk/src/access/users.ts](../../../../packages/sdk/src/access/users.ts)"
  - "[code://packages/sdk/src/host/root.ts](../../../../packages/sdk/src/host/root.ts)"
---

Hosts now enable or disable per-person sign-in explicitly with `"people": { "enabled": boolean, "file"?: string }`, defaulting `file` to `users.json` beside `config.json`.
Legacy `"users": "<path>"` remains a deprecated alias with an `ahpd doctor` rewrite hint.
Direct writes to `users` are refused across CLI, HTTP, and WS.
First-run `ahpd configure` asks whether to manage people separately from adding a person, startup and `ahpd status` report empty directories live, and SDK root `_meta` advertises `ahpd.people`.
Combining `withoutConnectionToken` with `people.enabled: true` or `--users` is refused at startup, CLI, HTTP, and WS.

## What was built

- [`code://packages/server/src/config.ts`](../../../../packages/server/src/config.ts) - `PeopleSetting`, `peopleFileOf`, `PEOPLE_OFF_NOTE`, path anchoring for `people.file`, in-memory `ConfigOverride` layer folding, simultaneous `users` + `people` refusal, and legacy `users` warning.
- [`code://packages/server/src/commands/options.ts`](../../../../packages/server/src/commands/options.ts) - canonical `people` schema in `configSchema` (with `--users` kept CLI-only), `WITHOUT_TOKEN_AND_PEOPLE` checks, side-effect-free `checkSecret`, and exported `peopleIn`.
- [`code://packages/server/src/rootconfig.ts`](../../../../packages/server/src/rootconfig.ts) - `people` classified `root-only`, `PEOPLE_OFF_NOTE` on schema and remote disable, full-fold startup validation (`optionsFrom` + `checkSecret`), legacy `users` read normalization, and `DEPRECATED_USERS_REFUSAL`.
- [`code://packages/server/src/commands/configure.ts`](../../../../packages/server/src/commands/configure.ts) - "Manage people on this host?" prompt (default yes on first run, no on existing files) and legacy `users` rewrite.
- [`code://packages/server/src/commands/user.ts`](../../../../packages/server/src/commands/user.ts) - shared `PEOPLE_OFF_REFUSAL` and `resolvePeoplePath` reused by `user`, `team`, `token`, and `node` CLIs.
- [`code://packages/server/src/commands/nodes.ts`](../../../../packages/server/src/commands/nodes.ts) - uses `resolvePeoplePath` so `node` commands share the same refusal message.
- [`code://packages/server/src/commands/run.ts`](../../../../packages/server/src/commands/run.ts) - announces `people <path>` and empty-directory notice when people are enabled with zero users.
- [`code://packages/server/src/daemon.ts`](../../../../packages/server/src/daemon.ts) - stores `usersFile` on `Running` for detached status inspection.
- [`code://packages/server/src/commands/status.ts`](../../../../packages/server/src/commands/status.ts) - reports live `people: { enabled, empty? }` with `empty` gated on root or `user:read` over HTTP and always shown locally.
- [`code://packages/sdk/src/types/users.ts`](../../../../packages/sdk/src/types/users.ts) - optional synchronous `empty?(): boolean` on `Users`.
- [`code://packages/sdk/src/access/users.ts`](../../../../packages/sdk/src/access/users.ts) - synchronous `empty()` implementation on `fileUsers`.
- [`code://packages/sdk/src/host/root.ts`](../../../../packages/sdk/src/host/root.ts) - `'ahpd.people': { enabled, empty? }` in `metaFor`, gating `empty` on root or `user:read`.
- [`code://docs/server/USERS.md`](../../../../docs/server/USERS.md) - documents the `people` switch, empty directory notice, lockout warning, and `withoutConnectionToken` refusal.
- [`code://docs/server/CONFIGURE.md`](../../../../docs/server/CONFIGURE.md) - documents "Manage people on this host?" and `people` in `config.json`.
- [`code://docs/server/REMOTE.md`](../../../../docs/server/REMOTE.md) - updates the HTTP API table for `people`.

## Verified

- `./node_modules/.bin/tsc -p tsconfig.json --noEmit` passed with 0 errors.
- `node scripts/boundary.mjs && node scripts/sdk-range.mjs && node tools/i18n-check.mjs` passed with 0 errors.
- Vitest suites passed across `packages/sdk/test/root-config.test.ts` and 11 server test files (`config-check`, `config-layers`, `config-set`, `config-write-parity`, `doctor`, `server-commands`, `server-configure`, `server-root-config`, `server-secret`, `token-command`, `server-node-forward`), totaling 440+ tests.
- Repository audit confirmed zero existing configs or tests combine `withoutConnectionToken` with `users`.

## Departures from the plan

- Removed `users?: string` from `interface Config` so `keyof Config` matches `keyof typeof configSchema.properties` (matching `http` -> `httpApi`).
- Added `WITHOUT_TOKEN_AND_PEOPLE` check in `optionsFrom` in addition to `checkConfig` and `secret()` so mixed flag + config combinations fail immediately.

## Left for later

- None.
