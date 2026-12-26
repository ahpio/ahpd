---
title: Wire deploy lists, operations, tools, tests, and docs
status: done
depends:
  - task-05-deploy-pipeline-and-strategies.md
layer: "packages/deploy"
refs:
  - "[code://packages/services/src/plugin.ts](../../../../packages/services/src/plugin.ts) - plugin apply pattern for lists, grants, triggers, tools, and closers"
  - "[code://packages/services/src/core/tools.ts](../../../../packages/services/src/core/tools.ts) - grouped agent tools pattern"
  - "[code://packages/server/test/plugin-contracts.test.ts#L30-L65](../../../../packages/server/test/plugin-contracts.test.ts#L30-L65) - built-in plugin manifest contract verification"
  - "[code://packages/server/test/plugin-icons.test.ts#L470-L490](../../../../packages/server/test/plugin-icons.test.ts#L470-L490) - built-in plugin icon verification"
  - "[code://packages/server/test/plugin-compat.test.ts#L165-L180](../../../../packages/server/test/plugin-compat.test.ts#L165-L180) - built-in plugin SDK compatibility verification"
---

## Objective

Register the `deployments` and `releases` instance lists (`<service>/<id>`), `<kind>/deploy` on `x-ahpd-services://`, and `rollback`, `pin`, and `unpin` on `releases`.
Add dynamic service-instance syncing, configurable `tools`, the `deploy` trigger type, README, and full automated test coverage.

## Files

- `CREATE: packages/deploy/src/plugin.ts` - register grants, `deployment` and `release` instance lists, dynamic service instance watcher, `<kind>/deploy`, trigger type, tools, and closer.
- `CREATE: packages/deploy/src/tools.ts` - configurable agent tools (`tools.read` and `tools.write`) filtering reads by list grant and `service:get`.
- `CREATE: packages/deploy/README.md` - package usage, options, grants (including `plugin:deploy`'s `service:control`), folder layout, and security boundaries.
- `CREATE: packages/deploy/test/deploy-core.test.ts` - tests for grants, `service:rollback:web/*` vs `webadmin/*`, instance lifecycle, `allowedUsers`, `tools` option, locks, rollback, switch-back, crash recovery, and services independence.
- `CREATE: packages/deploy/test/deploy-git-artifact.test.ts` - tests for real local git repos, artifact HTTPS/checksum/untar safety, process-group timeout, and `vault exec`.
- `UPDATE: packages/server/test/plugin-contracts.test.ts:30-65` - add `deploy` to built-in plugin contract verification.
- `UPDATE: packages/server/test/plugin-icons.test.ts:470-490` - add `deploy` to built-in plugin icon verification.
- `UPDATE: packages/server/test/plugin-compat.test.ts:165-180` - add `deploy` to built-in plugin SDK compatibility verification.

## Steps

1. Implement `packages/deploy/src/plugin.ts` registering `service` (`deploy`, `rollback`), `deployment`, and `release` grants.
2. Register `deployment` (`x-ahpd-deployments`) and `release` (`x-ahpd-releases`) as `instances: true` lists requiring both list grant and `service:get` per service.
3. Subscribe to `x-ahpd-services://` to add and remove host-owned instances (`owner: 'host'`) as services appear and go.
4. Register long operation `deploy` onto `x-ahpd-services` kinds with `grant: 'service:deploy'`, `offered` checking `record.deploy`, and `ListProcesses` streaming step progress.
5. Register `rollback` (`service:rollback`), `pin` (`release:put`), and `unpin` (`release:put`) on `releases`, and emit `deploy` trigger events.
6. Implement `packages/deploy/src/tools.ts` respecting `tools.read` and `tools.write` and filtering reads by list grant and `service:get`.
7. Write `deploy-core.test.ts` verifying `service:rollback:web/*` refuses `webadmin/*`, dynamic instances, visibility, and that `packages/services` never imports `@ahpd/deploy`.
8. Write `deploy-git-artifact.test.ts` testing git worktrees, artifact HTTPS/SHA-256/untar safety, process-group timeout, and `vault exec`.
9. Add `deploy` to `plugin-contracts.test.ts`, `plugin-icons.test.ts`, and `plugin-compat.test.ts`, and write `packages/deploy/README.md`.

## Validation

- Run `pnpm build`, `node scripts/boundary.mjs`, `node scripts/sdk-range.mjs`, and `node tools/i18n-check.mjs`.
- Run `vitest` on `packages/services/test`, `packages/sdk/test`, `packages/deploy/test`, and server plugin tests.
- Confirm every check passes with zero warnings or failures.

## Resume
