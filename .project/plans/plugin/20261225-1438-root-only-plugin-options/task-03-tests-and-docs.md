---
title: Add tests, update plugin docs, and verify CI checks
status: done
depends:
  - task-02-enforce-write-surfaces.md
layer: "tests and docs"
refs:
  - "[code://packages/server/test/readonly.test.ts](../../../../packages/server/test/readonly.test.ts) - existing readOnly test suite"
  - "[code://docs/plugins/PLUGINS.md#L140-L175](../../../../docs/plugins/PLUGINS.md#L140-L175) - plugin optionsSchema documentation"
---

## Objective

Cover the root-only marker across schema combinators, every write surface, disabled plugins, unreadable manifests, no-users hosts, and `rootConfigWrite: "replaced"`, and document it in `docs/plugins/PLUGINS.md`.

## Files

- `UPDATE: packages/server/test/readonly.test.ts` - add unit and integration tests for the root-only marker across `allOf`/`anyOf`/`oneOf`/`$ref`, unresolvable `$ref`, `x-ahpd/plugins/options`, HTTP `plugin config set`/`unset`, CLI, `root/configChanged`, disabled plugins, and no-users hosts.
- `UPDATE: docs/plugins/PLUGINS.md:140-175` - document the root-only option marker, how it differs from `readOnly: true`, and which callers may change it.

## Steps

1. Add schema-walker tests for the root-only marker covering nested properties, `allOf`, `anyOf`, `oneOf`, local `$ref`, and fail-closed unresolvable `$ref`.
2. Add end-to-end tests for root, non-root `plugin:options` and `config:write`, CLI, no-users hosts, disabled plugins, and `replaced` mode.
3. Update `docs/plugins/PLUGINS.md` to document the root-only marker alongside `readOnly: true`.
4. Close the plan with `implemented.md` and run all tests, typechecks, boundary, sdk-range, docs build, and prose lint.

## Validation

- Run `vitest run packages/server/test/readonly.test.ts packages/server/test/plugin-config.test.ts packages/server/test/server-root-config.test.ts packages/services/test`.
- Run `node scripts/boundary.mjs`, `node scripts/sdk-range.mjs`, `tsc -p tsconfig.json --noEmit`, and `vitepress build docs`.
- Run `node .agents/skills/do-spec/scripts/lint-prose.mjs .project/plans/plugin/20261225-1438-root-only-plugin-options` with zero findings.

## Resume

Done.
Added unit and end-to-end tests across all write surfaces, documented `rootOnly: true` in `docs/plugins/PLUGINS.md`, and verified all checks pass.
