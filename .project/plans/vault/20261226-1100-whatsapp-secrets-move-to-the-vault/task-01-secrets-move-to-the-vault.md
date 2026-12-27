---
title: WhatsApp secrets move to the vault
status: done
depends: []
layer: "sdk connectors, whatsapp"
refs:
  - "[code://packages/sdk/src/connectors/channel.ts](../../../../packages/sdk/src/connectors/channel.ts) - the move on open and the read that holds a plain value back"
  - "[code://packages/whatsapp/src/adapter.ts](../../../../packages/whatsapp/src/adapter.ts) - the schema"
---

## Objective

The WhatsApp schema marks its three credentials secret.
The connectors channel moves a plain value of a secret field to the vault when it opens a record, and a read never answers one.

## Files

- `UPDATE: packages/whatsapp/src/adapter.ts:780-782` - `secret: true` on `token`, `appSecret` and `verifyToken`, with true descriptions.
- `UPDATE: packages/sdk/src/connectors/channel.ts` - `movePlain`, `raisePlain`, `plainHeld`, `everyValueHeld`, and the put that keeps a plain value sent back as `<set>`.
- `UPDATE: packages/sdk/test/connectors-channel.test.ts` - the move, the record that is off, the vault that refuses, and the unregistered adapter.
- `UPDATE: packages/whatsapp/test/whatsapp.test.ts` - the schema, a fresh put, the move with the webhook and a send, and the vault that refuses.
- `UPDATE: packages/whatsapp/README.md` - the three fields are kept in the vault.
- `UPDATE: docs/plugins/PLUGINS.md` - one line on the move.
- `UPDATE: .project/specs/vault.md` - the scenario of a connector's secret field.

## Steps

1. Mark the three WhatsApp fields `secret: true` and fix their descriptions.
2. Move each plain value through `keepSecrets` in `openOne`, before the record opens.
3. Raise the `plain-secret` alert when the vault refuses, and clear it after a move.
4. Answer a plain value of a secret field as `HELD` in `connectorRow`.
5. Keep a plain value in `prepare` when the put sends `HELD` or an empty field.
6. Write the tests and the docs.

## Validation

- `npx vitest run packages/whatsapp/test/whatsapp.test.ts` passes 13 tests.
- `npx vitest run packages/sdk/test/connectors-channel.test.ts` passes 79 tests.
- `pnpm typecheck` and `pnpm build` pass.

## Resume

Done on 2026-12-26.
