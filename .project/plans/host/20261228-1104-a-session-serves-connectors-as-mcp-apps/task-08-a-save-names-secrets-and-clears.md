---
title: A save names secrets and clears what the file leaves out
status: done
depends:
  - task-07-a-page-is-the-settings-file.md
layer: sdk
refs:
  - "[code://packages/sdk/src/access/vault.ts#L139-L166](../../../../packages/sdk/src/access/vault.ts#L139-L166) - `vaultRefusal`, the rule `ahpd vault list` asks, shared"
  - "[code://packages/server/src/commands/vault.ts#L47-L88](../../../../packages/server/src/commands/vault.ts#L47-L88) - `mayWrite` and `mayList`, which now ask `vaultRefusal`"
  - "[code://packages/sdk/src/connectors/channel.ts#L1501-L1513](../../../../packages/sdk/src/connectors/channel.ts#L1501-L1513) - `mayName`, the move's `allowReference` on an update"
  - "[code://packages/sdk/src/connectors/channel.ts#L2707-L2779](../../../../packages/sdk/src/connectors/channel.ts#L2707-L2779) - `updated`, with a new reference and `replace`"
  - "[code://packages/sdk/src/host/mcpchannel.ts](../../../../packages/sdk/src/host/mcpchannel.ts) - a save sends `replace: true`"
---

## Objective

`connector/update` takes a new `$secret` reference to a secret the person may read in the vault.
A save of the settings file clears what the file leaves out, and refuses a required field left out.

## Files

- `UPDATE: packages/sdk/src/access/vault.ts` - `vaultRefusal`, the vault's rule per scope.
- `UPDATE: packages/server/src/commands/vault.ts` - `mayWrite` and `mayList` ask `vaultRefusal`.
- `UPDATE: packages/sdk/src/connectors/channel.ts` - `replace`, a new reference on an update, and `mayName`.
- `UPDATE: packages/sdk/src/host/mcpchannel.ts` - a save sends `replace: true`, and takes any reference.
- `UPDATE: packages/sdk/test/host-connector-mcp-channel.test.ts` - references, clearing and a partial update.
- `UPDATE: docs/plugins/PLUGINS.md` - a save clears, and *A secret reference on an update*.
- `UPDATE: docs/server/GATEWAY.md` - `--replace`, and a reference on an update.

## Steps

1. Move the vault commands' rule per scope to `vaultRefusal`, and ask it from `mayWrite` and `mayList`.
2. Hand on a reference other than the one held, in `updated`.
3. Pass `allowReference` to the move on an update, asking `vaultRefusal` for `read`.
4. Add `replace` to `connector/update`, which clears what is not sent and refuses a required field.
5. Send `replace: true` from a save of the settings file.

## Validation

- *a save of a connector's settings file* checks an own reference, another person's, an admin's and root's.
- The same block checks a cleared field, a refused required field, and a partial update.
- `packages/server/test/vault-command.test.ts` passes unchanged.
- `pnpm typecheck`, `pnpm i18n`, `node tools/schema.mjs` and the full `pnpm test` pass.

## Resume

Done on 2026-12-29.
