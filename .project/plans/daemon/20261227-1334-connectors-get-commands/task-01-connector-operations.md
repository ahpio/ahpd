---
title: The connectors channel lists create, update and check as operations
status: done
depends: []
layer: sdk
refs:
  - "[code://packages/sdk/src/connectors/channel.ts](../../../../packages/sdk/src/connectors/channel.ts) - `operationsOf`, `offersOn`, `runOperation`, `putOne` and the `check` method"
---

## Objective

`x-ahpd-connectors` lists `connector/create`, `connector/update`, `connector/check`, `connector/enable`, `connector/disable` and `connector/remove`, and `x-ahpd/invokeOperation` runs each through the code its fixed command runs.

## Files

- `UPDATE: packages/sdk/src/connectors/channel.ts` - the operation list, the offers of a row, and the runs of create, update and check.
- `UPDATE: packages/sdk/src/index.ts` - export the static list of connector operations.
- `UPDATE: packages/sdk/src/i18n/es.json` - the text of create, update and check.
- `UPDATE: packages/sdk/src/i18n/pt.json` - the text of create, update and check.
- `UPDATE: packages/sdk/test/connectors-channel.test.ts` - the new ids, and the new operations.

## Steps

1. Export `connectorOperations()` from `channel.ts`, the list with the `connector/` prefix, so a caller reads it with no channel.
2. Give `connector/create` the scope `list` and an input schema of id, adapter, owner, title, tags, sessionDefault and config.
3. Give `connector/update` the scope `connector` and the same schema with no required field and no id.
4. Make `offersOn` answer update, check when the connector is open, the toggle, and remove.
5. Run create through `putOne` after refusing an id the collection holds.
6. Run update through `putOne` with the record's own values under the ones sent, and each kept secret sent as `""`.
7. Move the body of the `check` method into `checkRow`, and run `connector/check` through it.
8. Add the text of the three new operations to the Spanish and Portuguese catalogs.
9. Update the tests to the new ids, and add tests for create, update and check.

## Validation

- `packages/sdk/test/connectors-channel.test.ts`: create refuses a taken id, update keeps an unsent secret, and check answers the row.
- `pnpm --filter @ahpd/sdk test` passes.

## Resume

Done 2026-12-27. `connectorOperations()` is exported from the sdk, and the channel runs create and update through `putOne` and check through `checkRow`. An update sends each kept secret as `""`, which `putOne` keeps; a `fromEnv` field is sent as it is.
