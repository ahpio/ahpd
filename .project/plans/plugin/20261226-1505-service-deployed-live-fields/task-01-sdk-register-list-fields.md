---
title: Add opt-in host.registerListFields API and list channel enrichment
status: done
depends: []
layer: "packages/sdk"
refs:
  - "[code://packages/sdk/src/types/lists.ts#L105-L522](../../../../packages/sdk/src/types/lists.ts#L105-L522) - ListDeclaration, ListOperation, and ServedList types"
  - "[code://packages/sdk/src/types/plugin.ts#L1985-L2310](../../../../packages/sdk/src/types/plugin.ts#L1985-L2310) - PluginHost and PluginContribution types"
  - "[code://packages/sdk/src/plugins/validate.ts#L1215-L1320](../../../../packages/sdk/src/plugins/validate.ts#L1215-L1320) - checkList and checkListOperation"
  - "[code://packages/sdk/src/plugins/plugins.ts#L780-L905](../../../../packages/sdk/src/plugins/plugins.ts#L780-L905) - fold list and operation wiring"
  - "[code://packages/sdk/src/lists/channel.ts#L435-L1285](../../../../packages/sdk/src/lists/channel.ts#L435-L1285) - listChannel live fields, rows, schema, and changed()"
---

## Objective

Add `acceptsFields?: boolean` on `ListDeclaration` and `host.registerListFields(...)` in `@ahpd/sdk` so plugins can attach read-only live fields to lists whose owners opt in.

## Files

- `UPDATE: packages/sdk/src/types/lists.ts` - add `acceptsFields?: boolean` on `ListDeclaration`, plus `ListFieldRow`, `ListFields`, `ListFieldsHandle`, `ServedListFields`, and `ServedList.fields`.
- `UPDATE: packages/sdk/src/types/plugin.ts` - add `registerListFields` on `PluginHost`, `listFields` on `PluginContribution`, and document `contracts.listFields`.
- `UPDATE: packages/sdk/src/types/index.ts` - export `ListFieldRow`, `ListFields`, `ListFieldsHandle`, and `ServedListFields`.
- `UPDATE: packages/sdk/src/plugins/validate.ts` - validate `acceptsFields` in `checkList` and add `checkListFields`.
- `UPDATE: packages/sdk/src/plugins/plugins.ts` - implement `registerListFields`, check `contracts.listFields`, and resolve opt-in plus field collisions in `fold()`.
- `UPDATE: packages/sdk/src/lists/channel.ts` - merge added field schemas (`readOnly: true`, `x-ahpd-live: true`), block writes in `create`/`update`, batch-read added fields with frozen `{ id, instance?, kind }`, catch errors into warnings, and wire `changed(instance, id)`.
- `CREATE: packages/sdk/test/list-fields.test.ts` - test opt-in gating, refusal warning when not opted in, load-order independence, schema projection, collision drops, write refusal, narrowed row projection, error isolation, and live `changed()` pushes.

## Steps

1. Add `acceptsFields?: boolean` to `ListDeclaration` and define `ListFieldRow`, `ListFields`, `ListFieldsHandle`, `ServedListFields`, and `ServedList.fields` in `packages/sdk/src/types/lists.ts`.
2. Add `registerListFields` to `PluginHost`, `listFields` to `PluginContribution`, and export the public types from `packages/sdk/src/index.ts`.
3. Validate `acceptsFields` in `checkList` and add `checkListFields` in `packages/sdk/src/plugins/validate.ts`.
4. Implement `registerListFields` with `contracts.listFields` checks in `packages/sdk/src/plugins/plugins.ts`, enforcing `acceptsFields: true` and dropping collisions with warnings in `fold()`.
5. Update `packages/sdk/src/lists/channel.ts` to project added schemas, refuse writes, batch-read frozen `{ id, instance?, kind }`, isolate errors, and wire `changed()`.
6. Write unit and integration tests in `packages/sdk/test/list-fields.test.ts` covering every safety boundary and live update path.

## Validation

- Run `./node_modules/.bin/tsc -p packages/sdk` and confirm 0 errors.
- Run `./node_modules/.bin/vitest run packages/sdk/test/list-fields.test.ts packages/sdk/test/list-channel.test.ts` and confirm all tests pass.
