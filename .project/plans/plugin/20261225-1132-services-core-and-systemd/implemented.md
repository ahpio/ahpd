---
title: Services plugin core and systemd kind - implemented
date: 2026-12-25
refs:
  - git://c7c1fe9d3 - Commit 1 landing the two SDK #809 follow-ups
  - "[code://packages/services/package.json](../../../../packages/services/package.json) - plugin manifest with readOnly options, grants, and contracts"
  - "[code://packages/services/src/plugin.ts](../../../../packages/services/src/plugin.ts) - plugin entrypoint registering the service list, grants, tools, and kinds"
  - "[code://packages/services/src/core/register.ts](../../../../packages/services/src/core/register.ts) - kind-agnostic service list registration"
  - "[code://packages/services/src/core/policy.ts](../../../../packages/services/src/core/policy.ts) - field-level row grants, remoteCommands, and env policy"
  - "[code://packages/services/src/core/tools.ts](../../../../packages/services/src/core/tools.ts) - grouped agent tools relaying session owner grants"
  - "[code://packages/services/src/systemd/index.ts](../../../../packages/services/src/systemd/index.ts) - systemd user-manager kind adapter"
---

The repository now ships `@ahpd/services`, a standalone service management plugin with a kind-agnostic core and a `systemd --user` adapter, plus the two PR #809 SDK follow-ups.
Operators can list, inspect, adopt, configure, control, audit, and run row actions on services without depending on `@ahpd/deploy`.

## What was built

- [`code://packages/sdk/src/types/lists.ts`](../../../../packages/sdk/src/types/lists.ts) and [`code://docs/plugins/PLUGINS.md`](../../../../docs/plugins/PLUGINS.md) - clarified `rowKey` requirements for kinds with owned instances.
- [`code://packages/sdk/src/lists/channel.ts`](../../../../packages/sdk/src/lists/channel.ts) and [`code://packages/sdk/test/list-secrets.test.ts`](../../../../packages/sdk/test/list-secrets.test.ts) - emitted and tested the create key-mismatch warning on non-secret owned creates.
- [`code://packages/services/package.json`](../../../../packages/services/package.json) - first-party manifest marking `remoteCommands` and `allowedUsers` as `readOnly: true` and dropping `service:secrets`.
- [`code://packages/services/src/core/types.ts`](../../../../packages/services/src/core/types.ts) and [`code://packages/services/src/core/schema.ts`](../../../../packages/services/src/core/schema.ts) - neutral record schema with `provenance`, split `env` and `plainEnv`, and `serviceSecretPaths`.
- [`code://packages/services/src/core/policy.ts`](../../../../packages/services/src/core/policy.ts) - row-aware grant checks, `remoteCommands: false` blocking all callers including root, new `env` name command check, and `{ fromEnv }` refusal.
- [`code://packages/services/src/core/changelog.ts`](../../../../packages/services/src/core/changelog.ts), [`code://packages/services/src/core/actions.ts`](../../../../packages/services/src/core/actions.ts), and [`code://packages/services/src/core/monitor.ts`](../../../../packages/services/src/core/monitor.ts) - mode `0600` JSONL audit log, argv and localhost action runner, and periodic drift/health monitor with cached drift.
- [`code://packages/services/src/core/register.ts`](../../../../packages/services/src/core/register.ts) and [`code://packages/services/src/core/tools.ts`](../../../../packages/services/src/core/tools.ts) - generic `registerServiceKind` and 10 grouped agent tools (6 always on, 4 `optIn: true`).
- [`code://packages/services/src/systemd/units.ts`](../../../../packages/services/src/systemd/units.ts), [`code://packages/services/src/systemd/sidecar.ts`](../../../../packages/services/src/systemd/sidecar.ts), [`code://packages/services/src/systemd/systemctl.ts`](../../../../packages/services/src/systemd/systemctl.ts), and [`code://packages/services/src/systemd/index.ts`](../../../../packages/services/src/systemd/index.ts) - INI-preserving unit and timer files, `vault exec` wrapping, `NotifyAccess=all` for `Type=notify`, `allowedUsers` opt-in, prefixed-unit adoption, and `daemon-reload` drift logging.
- [`code://packages/services/test/services-core.test.ts`](../../../../packages/services/test/services-core.test.ts) and [`code://packages/services/test/services-systemd.test.ts`](../../../../packages/services/test/services-systemd.test.ts) - core, policy, tool-relay, architecture-invariant, and systemd test suites.

## Verified

- `vitest run` passed across `services-core.test.ts` (5 tests), `services-systemd.test.ts` (7 tests), `list-secrets.test.ts` (10 tests), `plugin-contracts.test.ts` (12 tests), `plugin-icons.test.ts` (43 tests), and `plugin-compat.test.ts`.
- `node scripts/boundary.mjs`, `node scripts/sdk-range.mjs`, `node tools/i18n-check.mjs`, `tsc -p packages/services`, `tsc -p tsconfig.json --noEmit`, `vitepress build docs`, `pnpm install --frozen-lockfile --offline`, and `pnpm --filter @ahpd/services pack` all passed.
- `node .agents/skills/do-spec/scripts/lint-prose.mjs` and `plans.mjs --all` passed with zero findings.

## Departures from the plan

- Added `'services'` to `packages/server/test/plugin-contracts.test.ts`, `plugin-icons.test.ts`, and `plugin-compat.test.ts` so server manifest checks cover `@ahpd/services`.

## Left for later

- PR 2: `launchd` kind adapter in `@ahpd/services`.
- PR 3: `@ahpd/deploy` plugin consuming the `deploy` block on service rows.
- Cross-user `LoadCredential=` secret delivery for non-own-user services.
