---
title: Every test script calls the launcher
status: todo
depends: [task-01-a-launcher-runs-vitest-and-reaps-after-it.md]
layer: "tools, packages, ci"
refs:
  - git://5325323da - beorn's fork: the same change in every `package.json` and in `ci.yml`
  - "[code://package.json#L30-L33](../../../../package.json#L30-L33) - the root test scripts"
  - "[code://.github/workflows/ci.yml#L151](../../../../.github/workflows/ci.yml#L151) - the computer shards"
---

## Objective

The root scripts, every package's `test` script and the CI computer shards call `node tools/test-run.mjs` in place of `vitest run`.
Every suite passes with the run's private `HOME`.

## Files

- `UPDATE: package.json:30-33` - `test`, `test:unit` and `test:processes` call the launcher.
- `UPDATE: packages/activepieces/package.json` - `test` calls the launcher.
- `UPDATE: packages/agent-acp/package.json` - `test` calls the launcher.
- `UPDATE: packages/agent-claude/package.json` - `test` calls the launcher.
- `UPDATE: packages/agent-cofold/package.json` - `test` calls the launcher.
- `UPDATE: packages/agent-pi/package.json` - `test` calls the launcher.
- `UPDATE: packages/bot/package.json` - `test` calls the launcher.
- `UPDATE: packages/computer/package.json` - `test` calls the launcher.
- `UPDATE: packages/push/package.json` - `test` calls the launcher.
- `UPDATE: packages/sdk/package.json` - `test` calls the launcher.
- `UPDATE: packages/server/package.json` - `test` calls the launcher.
- `UPDATE: packages/tasks/package.json` - `test` calls the launcher.
- `UPDATE: packages/tunnel-devtunnel/package.json` - `test` calls the launcher.
- `UPDATE: packages/webhook/package.json` - `test` calls the launcher.
- `UPDATE: .github/workflows/ci.yml:151` - the computer shards call the launcher.
- `UPDATE: DEVELOPER.md:93` - `pnpm test` runs vitest through the launcher, and what the launcher gives a run.

## Steps

1. Change each script from `vitest run <args>` to `node tools/test-run.mjs <args>`, keeping `node tools/schema.mjs` first where it is.
2. Change the CI computer shards the same way.
3. Run every package's suite through the test queue.
4. Fix each test that fails on the private `HOME` to name a folder of its own.
5. Say in DEVELOPER.md what the launcher gives a run.

## Validation

- `rg "vitest run" package.json packages/*/package.json .github/workflows` finds no test script.
- Every package's suite passes through the test queue.
- `check` and `check-windows` pass.

## Resume
