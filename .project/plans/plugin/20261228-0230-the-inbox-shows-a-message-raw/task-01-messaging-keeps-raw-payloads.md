---
title: Messaging keeps the raw payloads
status: done
depends: []
layer: messaging
refs:
  - "[code://packages/messaging/src/raw.ts](../../../../packages/messaging/src/raw.ts) - the option and the entries"
  - "[code://packages/messaging/src/hub.ts](../../../../packages/messaging/src/hub.ts) - `keepRaw`, `readRaw` and `pruneRaw`"
---

## Objective

Each message keeps what its platform handed for it, by the `raw` option.
`x-ahpd/messaging/raw` answers a reader who may read the conversation.

## Files

- `CREATE: packages/messaging/src/raw.ts` - the `raw` option, the cut entry, the age filter and the bound on entries.
- `UPDATE: packages/messaging/src/contract.ts` - `raw` on the `message`, `echo`, `status` and `reaction` events, and in what `send` answers.
- `UPDATE: packages/messaging/src/store.ts` - the `messaging-raw` collection: `getRaw`, `appendRaw`, `pruneRaw`, and removal with a conversation.
- `UPDATE: packages/messaging/src/hub.ts` - `keepRaw` on each message, echo, status, reaction, send, retry and media send; `readRaw` and `pruneRaw`.
- `UPDATE: packages/messaging/src/channel.ts` - the `x-ahpd/messaging/raw` command.
- `UPDATE: packages/messaging/src/plugin.ts` - read the `raw` option, open `messaging-raw`, and prune every hour.
- `UPDATE: packages/messaging/package.json` - the command in the contracts, and the options schema.
- `UPDATE: packages/messaging/README.md` - the options and *The raw view of a message*.
- `CREATE: packages/messaging/test/messaging-raw.test.ts` - keep, cut, directions, age, access, and WhatsApp end to end.

## Steps

1. Add `rawOptionsOf`, `rawEntryOf`, `freshEntries` and `withEntry` in `raw.ts`.
2. Add the raw collection to the store, keyed by the message id.
3. Call `keepRaw` after the hub saves a message, and after a status or reaction updates one.
4. Add `x-ahpd/messaging/raw`, with the grant and the `canReadConversation` check of the thread.
5. Declare `linkCodeTtlSeconds`, `defaultResponder` and `raw` in `optionsSchema`.

## Validation

- `packages/messaging/test/messaging-raw.test.ts`: 10 tests.
- `node tools/test-run.mjs packages/messaging packages/flow packages/bot`: all pass.

## Resume

Done 2026-12-28.
