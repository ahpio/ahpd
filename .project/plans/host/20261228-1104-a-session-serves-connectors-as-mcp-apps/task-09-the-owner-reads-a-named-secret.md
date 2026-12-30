---
title: The owner reads a named secret
status: done
depends:
  - task-08-a-save-names-secrets-and-clears.md
layer: sdk
refs:
  - "[code://packages/sdk/src/connectors/channel.ts#L1508-L1537](../../../../packages/sdk/src/connectors/channel.ts#L1508-L1537) - `mayName`, asked of the person and the owner"
  - "[code://packages/sdk/src/connectors/channel.ts#L1564-L1573](../../../../packages/sdk/src/connectors/channel.ts#L1564-L1573) - the move's `allowReference`, which keeps a held reference"
  - "[code://packages/server/src/commands/run.ts#L1161-L1165](../../../../packages/server/src/commands/run.ts#L1161-L1165) - `principalOf`, the owner as the host knows them"
---

## Objective

A new `$secret` reference on `connector/update` is readable by the person who sends it and by the connector's owner.
A host connector takes a `host:` secret alone, and an update that moves the connector asks the new owner.

## Files

- `UPDATE: packages/sdk/src/connectors/channel.ts` - `mayName` asks the owner, and `principalOf` is an option.
- `UPDATE: packages/server/src/commands/run.ts` - `principalOf` through `actingFor`.
- `UPDATE: packages/sdk/test/host-connector-mcp-channel.test.ts` - the owner's refusals and a move.
- `UPDATE: docs/plugins/PLUGINS.md` - *A secret reference on an update* names the owner.

## Steps

1. Ask `vaultRefusal` of the person, then of the owner the put writes.
2. Take a `host:` name alone on a host connector, and the team's own on a team's.
3. Keep a reference the record holds as itself, and ask it again only where the owner moves.
4. Hand the daemon's `actingFor` to the connectors channel as `principalOf`.

## Validation

- *a save of a connector's settings file* checks a host connector, a root save and a move.
- `pnpm typecheck`, `pnpm i18n`, `node tools/schema.mjs` and the full `pnpm test` pass.

## Resume

Done on 2026-12-29.
