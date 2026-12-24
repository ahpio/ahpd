---
title: Add tests and update docs for read-only plugin options
status: done
depends:
  - task-01-enforce-read-only-options.md
layer: "server and docs"
refs:
  - "[code://packages/server/test/plugin-config.test.ts](../../../../packages/server/test/plugin-config.test.ts) - CLI and HTTP plugin config tests"
  - "[code://packages/server/test/plugins-channel.test.ts](../../../../packages/server/test/plugins-channel.test.ts) - `x-ahpd/plugins/options` tests"
  - "[code://packages/server/test/server-root-config.test.ts](../../../../packages/server/test/server-root-config.test.ts) - `root/configChanged` plugin option tests"
  - "[code://docs/plugins/PLUGINS.md](../../../../docs/plugins/PLUGINS.md) - plugin `optionsSchema` documentation"
  - "[code://.project/specs/configuration.md](../../../../.project/specs/configuration.md) - configuration spec"
---

## Objective

Cover every read-only option path with automated tests, document `readOnly: true` for plugin authors, update the configuration spec, and delete the covered brief.

## Files

- `CREATE: packages/server/test/fixtures/plugin-readonly/package.json` - fixture manifest with top-level, nested, array, map, and secret `readOnly: true` options.
- `CREATE: packages/server/test/fixtures/plugin-readonly/index.ts` - minimal plugin entry for the fixture.
- `UPDATE: packages/server/test/plugin-config.test.ts` - test CLI and HTTP refusal for top-level, nested, disabled, and unreadable plugins.
- `UPDATE: packages/server/test/plugins-channel.test.ts` - test `x-ahpd/plugins/options` refusal on set, unset, disabled, nested, and unreadable plugins, plus `optionsSchema` exposure.
- `UPDATE: packages/server/test/server-root-config.test.ts` - test `root/configChanged` refusal on add, edit, clear, disabled, nested, and `replaced` mode preservation, plus unchanged sibling saves.
- `UPDATE: docs/plugins/PLUGINS.md` - document marking a plugin option `readOnly: true`.
- `UPDATE: .project/specs/configuration.md` - add the `readOnly` plugin option scenario.
- `DELETE: .project/briefs/a-plugin-option-is-read-only-from-the-file.md` - covered by this plan.

## Steps

1. Create the `plugin-readonly` test fixture in `packages/server/test/fixtures/plugin-readonly/`.
2. Add CLI and HTTP read-only option tests in `packages/server/test/plugin-config.test.ts`.
3. Add `x-ahpd/plugins/options` read-only tests in `packages/server/test/plugins-channel.test.ts`.
4. Add `root/configChanged` read-only tests in `packages/server/test/server-root-config.test.ts`.
5. Document `readOnly: true` plugin options in `docs/plugins/PLUGINS.md` and `.project/specs/configuration.md`.
6. Delete `.project/briefs/a-plugin-option-is-read-only-from-the-file.md`.

## Validation

- Run server tests, `teardown-check.test.ts`, `strippable.test.ts`, `server-commands.test.ts`, `scripts/boundary.mjs`, `tsc -p tsconfig.json --noEmit`, `lint-prose.mjs`, and `vitepress build docs`.

## Resume

Completed 2026-12-24. Added `plugin-readonly` fixture, tests across `plugin-config.test.ts`, `plugins-channel.test.ts`, and `server-root-config.test.ts`, docs in `docs/plugins/PLUGINS.md`, and the scenario in `.project/specs/configuration.md`; removed the covered brief.
