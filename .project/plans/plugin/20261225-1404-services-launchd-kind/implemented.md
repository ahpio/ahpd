---
title: Services plugin launchd kind - implemented
date: 2026-12-25
refs:
  - git://b8adfcaaa - Commit 1 fixing unescaped systemd WorkingDirectory specifiers
  - "[code://packages/services/src/core/register.ts](../../../../packages/services/src/core/register.ts) - kind-agnostic appliedVersion, pendingApply, and loaded-only apply offer"
  - "[code://packages/services/src/launchd/plist.ts](../../../../packages/services/src/launchd/plist.ts) - zero-dependency XML plist 1.0 parser and renderer"
  - "[code://packages/services/src/launchd/sidecar.ts](../../../../packages/services/src/launchd/sidecar.ts) - mode 0600 sidecar tracking accepted and applied revisions"
  - "[code://packages/services/src/launchd/launchctl.ts](../../../../packages/services/src/launchd/launchctl.ts) - injectable launchctl gui/<uid> client and combined log reader"
  - "[code://packages/services/src/launchd/index.ts](../../../../packages/services/src/launchd/index.ts) - launchd user-agent ServiceKindAdapter"
  - "[code://packages/services/package.json](../../../../packages/services/package.json) - launchd contract and rootOnly options"
  - "[code://packages/services/test/services-launchd.test.ts](../../../../packages/services/test/services-launchd.test.ts) - launchd unit and integration test suite"
---

`@ahpd/services` now ships the macOS `launchd` user-agent kind alongside `systemd`, plus the #810 follow-up preserving hand-edited `systemd` `WorkingDirectory=` specifiers.
Operators on macOS get the same lifecycle, drift adoption, `allowedUsers` opt-in, `vault exec` secrets, and audit logging while seeing saved-versus-applied state (`pendingApply`) without implicit restarts.

## What was built

- [`code://packages/services/src/systemd/units.ts`](../../../../packages/services/src/systemd/units.ts), [`code://packages/services/src/systemd/sidecar.ts`](../../../../packages/services/src/systemd/sidecar.ts), and [`code://packages/services/src/systemd/index.ts`](../../../../packages/services/src/systemd/index.ts) - flagged unescaped `WorkingDirectory=` specifiers as `unclassified` drift (`service:command`), preserved raw `WorkingDirectory=` on untouched edits, and escaped explicit `cwd` writes.
- [`code://packages/services/src/core/types.ts`](../../../../packages/services/src/core/types.ts), [`code://packages/services/src/core/schema.ts`](../../../../packages/services/src/core/schema.ts), [`code://packages/services/src/core/register.ts`](../../../../packages/services/src/core/register.ts), and [`code://packages/services/src/core/tools.ts`](../../../../packages/services/src/core/tools.ts) - projected `appliedVersion` and `pendingApply`, gated `apply` on loaded rows for `apply-and-restart` kinds, and added `validateRecord`.
- [`code://packages/services/src/launchd/plist.ts`](../../../../packages/services/src/launchd/plist.ts), [`code://packages/services/src/launchd/sidecar.ts`](../../../../packages/services/src/launchd/sidecar.ts), [`code://packages/services/src/launchd/launchctl.ts`](../../../../packages/services/src/launchd/launchctl.ts), and [`code://packages/services/src/launchd/index.ts`](../../../../packages/services/src/launchd/index.ts) - XML-escaped plist renderer refusing control characters and DTD/binary plists, combined `<logDir>/<name>.log`, `allowedUsers` guard, `vault exec`, prefixed-plist adoption, and `unreachable` degradation.
- [`code://packages/services/src/plugin.ts`](../../../../packages/services/src/plugin.ts) and [`code://packages/services/package.json`](../../../../packages/services/package.json) - enabled `launchd` by default on `darwin` and marked `launchd.labelPrefix`, `launchd.agentDir`, and `launchd.logDir` as `rootOnly: true`.
- [`code://packages/services/test/services-launchd.test.ts`](../../../../packages/services/test/services-launchd.test.ts) and [`code://packages/services/README.md`](../../../../packages/services/README.md) - added comprehensive `launchd` tests (including plist injection and `%`/`$` round-trips) and updated documentation.

## Verified

- `vitest run` passed across `services-core.test.ts` (5 tests), `services-systemd.test.ts` (8 tests), `services-launchd.test.ts` (7 tests), `plugin-contracts.test.ts` (12 tests), `plugin-icons.test.ts` (43 tests), `plugin-compat.test.ts` (53 tests), and `schema-gaps.test.ts` (34 tests).
- `node scripts/boundary.mjs`, `node scripts/sdk-range.mjs`, `node tools/i18n-check.mjs`, `tsc -p packages/services`, `tsc -p tsconfig.json --noEmit`, `vitepress build docs`, `lint-prose.mjs`, and `plans.mjs --all` all passed.

## Departures from the plan

- none.

## Left for later

- PR 3: `@ahpd/deploy` plugin consuming the `deploy` block on service rows.
