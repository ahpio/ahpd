---
title: Wire workspace, add comprehensive tests, and verify CI checks
status: done
depends:
  - task-03-systemd-kind.md
layer: "workspace and tests"
refs:
  - "[code://package.json](../../../../package.json) - workspace build script"
  - "[code://tsconfig.json](../../../../tsconfig.json) - workspace paths"
  - "[code://scripts/boundary.mjs](../../../../scripts/boundary.mjs) - dependency boundary check"
  - "[code://scripts/sdk-range.mjs](../../../../scripts/sdk-range.mjs) - peer SDK range check"
---

## Objective

Register `@ahpd/services` in the workspace and lockfile, add thorough core and `systemd` tests, and verify every build, lint, boundary, and CI check.

## Files

- `UPDATE: package.json:14-18` - add `tsc -p packages/services` to the workspace `build` script.
- `UPDATE: tsconfig.json:10-22` - add `@ahpd/services` path mapping.
- `UPDATE: pnpm-lock.yaml` - refresh workspace lockfile for `packages/services`.
- `CREATE: packages/services/test/services-core.test.ts` - test policy, row-aware grants, `remoteCommands`, `configure` full-`env`, `setCommand`, `env`/`plainEnv` rules, `fromEnv`/non-host refusals, row actions, change log, monitor, and architecture assertions (no kind names in core, no deploy import).
- `CREATE: packages/services/test/services-systemd.test.ts` - test unit/timer round-trip preserving comments/unknown keys, `vault exec` wrapping, `NotifyAccess=all`, drift detection and `accept`, `daemon-reload` with drift logging, `journalctl` bounds, and supervisor unreachable handling.

## Steps

1. Update root `package.json`, `tsconfig.json`, and `pnpm-lock.yaml` for `@ahpd/services`.
2. Write unit and integration tests in `packages/services/test/services-core.test.ts` and `packages/services/test/services-systemd.test.ts`.
3. Close the plan with `implemented.md` and run all validation commands.

## Validation

- Run `npx vitest run packages/services/test packages/sdk/test/list-secrets.test.ts`.
- Run `pnpm build`, `pnpm typecheck`, `pnpm boundary`, `pnpm sdk-range`, and `npx vitepress build docs`.
- Run `node .agents/skills/do-spec/scripts/lint-prose.mjs .project/plans/plugin/20261225-1132-services-core-and-systemd` and confirm zero findings.

## Resume

Done.
Wired `packages/services` into root build, TypeScript paths, `pnpm-lock.yaml`, and server plugin checks, and verified all unit, contract, icon, compatibility, boundary, and docs checks pass.
