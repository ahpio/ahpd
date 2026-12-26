---
title: Add rootOnly tools option to services
status: done
depends:
  - task-01-services-prefix-validation.md
layer: "packages/services"
refs:
  - "[code://packages/services/package.json#L85-L176](../../../../packages/services/package.json#L85-L176) - manifest optionsSchema for services"
  - "[code://packages/services/src/plugin.ts#L70-L235](../../../../packages/services/src/plugin.ts#L70-L235) - option normalization and tool registration"
  - "[code://packages/services/src/core/tools.ts](../../../../packages/services/src/core/tools.ts) - grouped always-on and optIn agent tools"
---

## Objective

Add a `rootOnly: true` `tools` option to `@ahpd/services`.
Support `tools.read` (`on`, `optIn`, `off`; default `on`) and `tools.write` (`optIn`, `off`; default `optIn`, never `on`).

## Files

- `UPDATE: packages/services/package.json:85-176` - add `rootOnly: true` `tools` schema with `read` (`on`, `optIn`, `off`) and `write` (`optIn`, `off`).
- `UPDATE: packages/services/src/core/types.ts` - add `ToolsReadMode`, `ToolsWriteMode`, and `tools` field on `ServicesOptions`.
- `UPDATE: packages/services/src/plugin.ts:20-235` - normalize and validate `tools.read` and `tools.write` (refusing `write: "on"`), passing modes to `createServicesTools`.
- `UPDATE: packages/services/src/core/tools.ts` - register read/operational and write tool groups according to `tools.read` and `tools.write`.
- `UPDATE: packages/services/test/services-core.test.ts` - test default behavior, `read: "optIn"`, `read: "off"`, `write: "off"`, refusal of `write: "on"`, and `rootOnly` schema enforcement.

## Steps

1. Add `tools` (`rootOnly: true`) to `packages/services/package.json` with `read` (`on`, `optIn`, `off`) and `write` (`optIn`, `off`).
2. Add `ToolsReadMode` and `ToolsWriteMode` to `packages/services/src/core/types.ts` and `ServicesOptions`.
3. Normalize `tools` in `packages/services/src/plugin.ts`, defaulting to `read: 'on'` and `write: 'optIn'` and throwing on `write: 'on'`.
4. Update `createServicesTools` in `packages/services/src/core/tools.ts` to omit `off` groups and apply `optIn: true` when requested.
5. Add tests covering default behavior, each valid mode combination, refusal of `write: 'on'`, and `rootOnly` schema blocking.

## Validation

- Run `vitest` on `packages/services/test/services-core.test.ts` and `packages/server/test/plugin-contracts.test.ts`.
- Commit this task as Commit 2 before starting the SDK and deploy commits.

## Resume
