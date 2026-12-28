---
title: The inbox shows a message raw - implemented
date: 2026-12-28
refs:
  - "[code://packages/messaging/src/raw.ts](../../../../packages/messaging/src/raw.ts)"
  - "[code://packages/messaging/src/channel.ts](../../../../packages/messaging/src/channel.ts)"
---

Each message keeps what its platform exchanged for it, and `x-ahpd/messaging/raw` reads it for whoever may read the conversation.
WhatsApp and Instagram hand the webhook entry of each message, echo, reaction and status, and the answer to each send.
ahpw's inbox opens it from a message's menu, on its branch `feat/inbox-raw`.

## What was built

- [`code://packages/messaging/src/raw.ts`](../../../../packages/messaging/src/raw.ts) - the `raw` option and the entries.
- [`code://packages/messaging/src/hub.ts`](../../../../packages/messaging/src/hub.ts) - `keepRaw`, `readRaw` and `pruneRaw`.
- [`code://packages/messaging/src/channel.ts`](../../../../packages/messaging/src/channel.ts) - `x-ahpd/messaging/raw`.
- [`code://packages/whatsapp/src/webhook.ts`](../../../../packages/whatsapp/src/webhook.ts) - the narrowed entry.
- [`code://packages/instagram/src/webhook.ts`](../../../../packages/instagram/src/webhook.ts) - the narrowed entry.

## Verified

- `packages/messaging/test/messaging-raw.test.ts`: 10 tests, one of them WhatsApp and messaging end to end with no credential kept.
- The messaging, WhatsApp, Instagram, flow and bot tests, and the server's plugin manifest tests: 38 files, 690 tests.

## Departures from the plan

- none.

## Left for later

- The thread does not say which messages have a payload, so the view says when none is kept.
