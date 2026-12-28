---
title: WhatsApp and Instagram hand their raw payloads
status: done
depends: [task-01-messaging-keeps-raw-payloads.md]
layer: whatsapp, instagram
refs:
  - "[code://packages/whatsapp/src/webhook.ts](../../../../packages/whatsapp/src/webhook.ts) - the parse of Meta's webhook"
  - "[code://packages/instagram/src/webhook.ts](../../../../packages/instagram/src/webhook.ts) - the parse of one entry"
---

## Objective

Each WhatsApp and Instagram event hands the webhook entry narrowed to its own item.
Each send hands the body of Meta's answer, and nothing of the request.

## Files

- `UPDATE: packages/whatsapp/src/webhook.ts` - `entryFor`, and `raw` on each message, reaction and status.
- `UPDATE: packages/whatsapp/src/graph.ts` - `SentMessage.response`, the body Meta answered.
- `UPDATE: packages/whatsapp/src/plugin.ts` - the driver's send hands `raw`.
- `UPDATE: packages/whatsapp/src/types.ts` - `raw` on the contract copy.
- `UPDATE: packages/instagram/src/webhook.ts` - `entryFor`, `raw` on each item, and `storyId` in place of `raw.story`.
- `UPDATE: packages/instagram/src/plugin.ts` - hand `raw` with the echo, reaction and read, and read `storyId`.
- `UPDATE: packages/instagram/src/driver.ts` - the send hands Meta's answer as `raw`.
- `UPDATE: packages/instagram/src/types.ts` - `raw` on the contract copy.
- `UPDATE: packages/whatsapp/test/whatsapp.test.ts` - the narrowed entry of a message, a reaction and a status.
- `UPDATE: packages/instagram/test/instagram.test.ts` - the narrowed entries, the send answer, and no token.

## Steps

1. Narrow the entry to one change and one item, with the contact that names it.
2. Hand it as `raw` on each event that maps to a message.
3. Hand the answer body from the driver's send.

## Validation

- `node tools/test-run.mjs packages/whatsapp packages/instagram`: all pass.

## Resume

Done 2026-12-28.
