---
title: WhatsApp connector secrets move to the vault - implemented
date: 2026-12-26
refs:
  - git://06d68464a
  - "[code://packages/sdk/src/connectors/channel.ts](../../../../packages/sdk/src/connectors/channel.ts)"
  - "[code://packages/whatsapp/src/adapter.ts](../../../../packages/whatsapp/src/adapter.ts)"
---

A WhatsApp connector keeps its access token, its app secret and its verify token in the vault, and its record holds references.
A record with a plain value in a secret field moves the value to the vault when the daemon opens it.
A read answers a reference as written and a plain value as `<set>`, so no client is given the value.

## What was built

- [`code://packages/whatsapp/src/adapter.ts`](../../../../packages/whatsapp/src/adapter.ts) - the three fields marked `secret: true`.
- [`code://packages/sdk/src/connectors/channel.ts`](../../../../packages/sdk/src/connectors/channel.ts) - `movePlain` on each open, the `plain-secret` alert, `plainHeld` and `everyValueHeld` on a read, and a put that keeps a plain value sent back.

## Verified

- `packages/whatsapp/test/whatsapp.test.ts` passes 13 tests:
  - the schema, and a fresh put;
  - the move, with the verify challenge, the webhook signature and a send through a fake Graph API;
  - a second open that moves nothing, and a vault that refuses.
- `packages/sdk/test/connectors-channel.test.ts` passes 79 tests:
  - the move and its log, and a record that is off;
  - a vault that refuses, its alert, and the save that moves the value;
  - an unregistered adapter.

## Departures from the plan

- none.

## Left for later

- nothing.
