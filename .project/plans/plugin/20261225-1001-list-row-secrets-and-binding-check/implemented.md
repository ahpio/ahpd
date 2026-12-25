---
title: Generic list row secrets and read-only vault binding check - implemented
date: 2026-12-25
refs:
  - git://93cc7d834
  - "[code://packages/sdk/src/channels/owners.ts](../../../../packages/sdk/src/channels/owners.ts)"
  - "[code://packages/sdk/src/types/lists.ts](../../../../packages/sdk/src/types/lists.ts)"
  - "[code://packages/sdk/src/types/plugin.ts](../../../../packages/sdk/src/types/plugin.ts)"
  - "[code://packages/sdk/src/kinds/operations.ts](../../../../packages/sdk/src/kinds/operations.ts)"
  - "[code://packages/sdk/src/lists/channel.ts](../../../../packages/sdk/src/lists/channel.ts)"
  - "[code://packages/sdk/src/plugins/validate.ts](../../../../packages/sdk/src/plugins/validate.ts)"
  - "[code://packages/sdk/src/plugins/plugins.ts](../../../../packages/sdk/src/plugins/plugins.ts)"
  - "[code://packages/server/src/plugins.ts](../../../../packages/server/src/plugins.ts)"
  - "[code://packages/server/src/commands/run.ts](../../../../packages/server/src/commands/run.ts)"
  - "[code://.project/briefs/the-host-keeps-a-machines-services.md](../../../../.project/briefs/the-host-keeps-a-machines-services.md)"
---

Every plugin list with `secret: true` fields or `ListKind.secretPaths` moves secrets into the vault before `kind.invoke` runs.
Failed writes restore previous values, and `remove` deletes own secrets.
Plugins query explicit bindings for their own lists through read-only `host.vaultBindingAllows`.

## What was built

- [`code://packages/sdk/src/channels/owners.ts`](../../../../packages/sdk/src/channels/owners.ts) - widened `SecretRules.subject`, `secretNameOf`, `ownerAllows`, and `refuseOwner` for lists, and added `checkedAtPaths`, `hasParentAt`, `allowReference`, and write/delete journaling to `moveSecrets`.
- [`code://packages/sdk/src/types/lists.ts`](../../../../packages/sdk/src/types/lists.ts) - added optional `secretPaths`, `mayReference`, and `rowKey` hooks to `ListKind`.
- [`code://packages/sdk/src/types/plugin.ts`](../../../../packages/sdk/src/types/plugin.ts) - added optional read-only `vaultBindingAllows` to `PluginHost`.
- [`code://packages/sdk/src/kinds/operations.ts`](../../../../packages/sdk/src/kinds/operations.ts) - added optional `checkedInput` to `OperationChannel`, invoked it in `invokeOperation`, and forwarded it in `pluginOperationChannels`.
- [`code://packages/sdk/src/lists/channel.ts`](../../../../packages/sdk/src/lists/channel.ts) - wired vault lookup, `ownerAllows`/`refuseOwner`, `checkedInput`, `moveSecrets` with commit/rollback, `writeOnlyHeld`, and `forgetAll` after `remove`.
- [`code://packages/sdk/src/plugins/validate.ts`](../../../../packages/sdk/src/plugins/validate.ts) - validated `secretPaths`, `mayReference`, and `rowKey` in `checkListKind`.
- [`code://packages/sdk/src/plugins/plugins.ts`](../../../../packages/sdk/src/plugins/plugins.ts) - passed the folded vault getter to `servedList` and scoped `host.vaultBindingAllows` strictly to lists registered by the calling plugin.
- [`code://packages/server/src/plugins.ts`](../../../../packages/server/src/plugins.ts) and [`code://packages/server/src/commands/run.ts`](../../../../packages/server/src/commands/run.ts) - wired `fileVaultBindings({ file: vaultBindingsPath() }).allows` into plugin loading.
- [`code://.project/briefs/the-host-keeps-a-machines-services.md`](../../../../.project/briefs/the-host-keeps-a-machines-services.md) - updated the record table for `env` plus `plainEnv` and recorded services' own `fromEnv` and instance-owner limits.

## Verified

- `packages/sdk/test/list-secrets.test.ts` (9 tests), `owners-nested-secrets.test.ts`, `list-channel.test.ts`, `list-instances.test.ts`, `list-row-operations.test.ts`, `list-runtime.test.ts`, `list-caller.test.ts`, `plugin-lists.test.ts`, `plugin-validate.test.ts`, `connectors-channel.test.ts`, `agents-channel.test.ts`, `tunnels-channel.test.ts`, `teardown-check.test.ts`, `strippable.test.ts`, `packages/server/test/vault-command.test.ts`, and `packages/server/test/vault-exec.test.ts` (16 files / 302 tests) passed.
- `tsc -p packages/sdk`, `tsc -p packages/server`, `tsc -p tsconfig.json --noEmit`, `scripts/boundary.mjs`, `scripts/sdk-range.mjs`, `lint-prose.mjs`, and `plans.mjs` passed.

## Departures from the plan

- None.

## Left for later

- `@ahpd/services` enforces its own `{ fromEnv }` and person/team-instance secret refusals in its own `create`/`update`/`configure` handlers.
