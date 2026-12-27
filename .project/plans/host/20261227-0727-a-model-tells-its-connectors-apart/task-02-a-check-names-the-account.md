---
title: A check says which account a connector is
status: done
depends: []
layer: "sdk, whatsapp, instagram"
refs:
  - "[code://packages/sdk/src/connectors/channel.ts](../../../../packages/sdk/src/connectors/channel.ts) - `checkOne` and `connectorRow`"
  - "[code://packages/whatsapp/src/adapter.ts](../../../../packages/whatsapp/src/adapter.ts) - the check"
---

## Objective

`CheckResult.account` names the account, the channel keeps it on the row and the ref, and the WhatsApp and Instagram checks fill it.

## Files

- `UPDATE: packages/sdk/src/types/connectors.ts` - `account` on `CheckResult` and `ConnectorRef`.
- `UPDATE: packages/sdk/src/connectors/channel.ts` - keep, clear and cut the account.
- `UPDATE: packages/sdk/src/host/connectorswitches.ts` - the account in the switch entry.
- `UPDATE: packages/whatsapp/src/adapter.ts` - the check reads the number and names it.
- `UPDATE: packages/whatsapp/README.md` - what the check says.
- `UPDATE: packages/sdk/test/connectors-channel.test.ts` - kept, cut and cleared.
- `UPDATE: packages/sdk/test/host-connector-switches.test.ts` - the entry's name.
- `UPDATE: packages/whatsapp/test/whatsapp.test.ts` - the label from a fake Graph.
- `UPDATE: packages/instagram/src/plugin.ts` - the check names `@username`.
- `UPDATE: packages/instagram/README.md` - what the check says.
- `UPDATE: packages/instagram/test/instagram.test.ts` - the label on each login, from a fake Graph.

## Steps

1. Add the field, and keep it beside the check outcome.
2. Add it to the row, the ref and the switch entry.
3. Read the number in WhatsApp's check, and name the username in Instagram's.
4. Write the cases.

## Validation

- The four test files pass.

## Resume

- Built `account` on the result, the row, the ref and the switch entry, WhatsApp's check over `getPhoneNumber`, and Instagram's `@username`.
- Tests: the channel, the switches, the WhatsApp and the Instagram suites pass.
