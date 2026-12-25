---
title: Add launchd tests, update docs, and verify CI checks
status: done
depends:
  - task-03-launchd-kind.md
layer: "services tests and docs"
refs:
  - "[code://packages/services/test/services-systemd.test.ts](../../../../packages/services/test/services-systemd.test.ts) - systemd test suite pattern"
  - "[code://packages/services/README.md](../../../../packages/services/README.md) - package documentation"
  - "[code://packages/server/test/plugin-contracts.test.ts](../../../../packages/server/test/plugin-contracts.test.ts) - shipped plugin contract verification"
---

## Objective

Cover every `launchd` lifecycle, security, plist-escaping, `pendingApply`, drift-adoption, and unreachable path with deterministic tests, update package docs, and verify every repo CI gate.

## Files

- `CREATE: packages/services/test/services-launchd.test.ts` - tests for `allowedUsers` opt-in, explicit `user` refusal, XML escaping and control-character refusal, `vault exec` wrapping, unmanaged key preservation, `pendingApply` saved-vs-applied without implicit restart, `apply`/`restart` `bootout`+`bootstrap`, prefixed-plist adoption with `remoteCommands: false`, schedule validation, bounded log reads, and `unreachable` degradation.
- `UPDATE: packages/services/README.md` - document `launchd` options, `allowedUsers` security warning for `~/Library/LaunchAgents`, `pendingApply` workflow, and disk-first adoption.
- `UPDATE: .project/briefs/the-host-keeps-a-machines-services.md` - align `launchd` notes with any choices made in PR 2.

## Steps

1. Write `packages/services/test/services-launchd.test.ts` using a fake `launchctl` command runner and temporary agent/log directories.
2. Update `packages/services/README.md` and the services brief with `launchd` behavior and opt-in details.
3. Close the plan with `implemented.md` and run all tests, builds, boundary, sdk-range, i18n, docs, and prose lint checks.

## Validation

- Run `vitest run packages/services/test packages/server/test/plugin-contracts.test.ts packages/server/test/plugin-icons.test.ts packages/server/test/plugin-compat.test.ts`.
- Run `node scripts/boundary.mjs`, `node scripts/sdk-range.mjs`, `node tools/i18n-check.mjs`, `tsc -p tsconfig.json --noEmit`, and `vitepress build docs`.
- Run `node .agents/skills/do-spec/scripts/lint-prose.mjs .project/plans/plugin/20261225-1404-services-launchd-kind` with zero findings.

## Resume

Done.
Added `services-launchd.test.ts` covering `allowedUsers`, `pendingApply`, `vault exec`, drift adoption, unsupported fields, XML escaping/injection, `%`/`$` round-trips, and unreachable degradation, and updated docs.
