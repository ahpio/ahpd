---
title: SDK row secrets, ListKind hooks, and validation
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/channels/owners.ts](../../../../packages/sdk/src/channels/owners.ts) - shared secret movement and cleanup helpers"
  - "[code://packages/sdk/src/types/lists.ts](../../../../packages/sdk/src/types/lists.ts) - `ListKind` contract"
  - "[code://packages/sdk/src/types/plugin.ts](../../../../packages/sdk/src/types/plugin.ts) - `PluginHost` contract"
  - "[code://packages/sdk/src/kinds/operations.ts](../../../../packages/sdk/src/kinds/operations.ts) - `OperationChannel` and `invokeOperation`"
  - "[code://packages/sdk/src/lists/channel.ts](../../../../packages/sdk/src/lists/channel.ts) - `listChannel` and `servedList`"
  - "[code://packages/sdk/src/plugins/validate.ts](../../../../packages/sdk/src/plugins/validate.ts) - `checkListKind`"
  - "[code://packages/sdk/src/plugins/plugins.ts](../../../../packages/sdk/src/plugins/plugins.ts) - `foldHostOptions` and `pluginHost`"
---

## Objective

The SDK moves list row secrets into the vault before `kind.invoke`, restores previous values on throw, and deletes own secrets on `remove`.
It validates `ListKind` hooks and exposes own-list-scoped `PluginHost.vaultBindingAllows`.

## Files

- `UPDATE: packages/sdk/src/channels/owners.ts:55-646` - widen `SecretRules.subject`, `secretNameOf`, `ownerAllows`, and `refuseOwner` for lists, and add `allowReference` and write/delete `journal` to `moveSecrets`.
- `UPDATE: packages/sdk/src/types/lists.ts:224-320` - add optional `secretPaths`, `mayReference`, and `rowKey` hooks to `ListKind`.
- `UPDATE: packages/sdk/src/types/plugin.ts:1099-1210` - add optional read-only `vaultBindingAllows` to `PluginHost`.
- `UPDATE: packages/sdk/src/kinds/operations.ts:250-650` - add optional `checkedInput` to `OperationChannel`, call it in `invokeOperation`, and forward it in `pluginOperationChannels`.
- `UPDATE: packages/sdk/src/lists/channel.ts:160-1091` - accept a vault getter, enforce `refuseOwner`, implement `checkedInput`, move secrets before `invoke` with rollback, mask `writeOnly` fields, and call `forgetAll` after `remove`.
- `UPDATE: packages/sdk/src/plugins/validate.ts:1317-1390` - validate `secretPaths`, `mayReference`, and `rowKey` functions in `checkListKind`.
- `UPDATE: packages/sdk/src/plugins/plugins.ts:880-915` - pass the folded vault getter to `servedList` and expose own-list-scoped `vaultBindingAllows` in `pluginHost`.

## Steps

1. Widen `SecretRules.subject`, `secretNameOf`, `ownerAllows`, and `refuseOwner` in `packages/sdk/src/channels/owners.ts` to support list subjects alongside `SecretSubject`.
2. Add optional `allowReference` and `journal` options to `moveSecrets` in `packages/sdk/src/channels/owners.ts`.
3. Add `secretPaths`, `mayReference`, and `rowKey` to `ListKind` in `packages/sdk/src/types/lists.ts`.
4. Add `vaultBindingAllows` to `PluginHost` in `packages/sdk/src/types/plugin.ts` and `HostRecordingOptions` in `packages/sdk/src/plugins/plugins.ts`.
5. Validate `secretPaths`, `mayReference`, and `rowKey` in `checkListKind` in `packages/sdk/src/plugins/validate.ts`.
6. Add optional `checkedInput` to `OperationChannel`, invoke it in `invokeOperation`, and forward it in `pluginOperationChannels` in `packages/sdk/src/kinds/operations.ts`.
7. Wire vault lookup, `refuseOwner`, `checkedInput`, `moveSecrets` with journal commit/rollback, `writeOnlyHeld`, and `forgetAll` in `packages/sdk/src/lists/channel.ts`.
8. Pass the folded vault getter to `servedList` and expose own-list-scoped `vaultBindingAllows` in `packages/sdk/src/plugins/plugins.ts`.

## Validation

- Run `npx tsc -p packages/sdk` and confirm clean compilation.
- Run existing SDK list, owner, and validation tests and confirm zero regressions.

## Resume

Implemented `owners.ts` extensions, `ListKind` secret hooks, `PluginHost.vaultBindingAllows`, `checkListKind` validation, `OperationChannel.checkedInput`, and `listChannel` secret movement, rollback, and cleanup.
