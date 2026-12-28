---
title: The inbox shows a message raw
domain: plugin
status: built
priority: medium
created: 2026-12-28
revalidated: 2026-12-28
changes:
  - specs/messaging-and-flows.md
refs:
  - git://2c056a1fa - the last commit that holds the idea this plan covers, .project/ideas/the-inbox-shows-a-message-raw.md
  - "[code://packages/messaging/src/raw.ts](../../../../packages/messaging/src/raw.ts) - the `raw` option, the cut to the cap, the age limit and the bound on entries"
  - "[code://packages/messaging/src/hub.ts#L220-L230](../../../../packages/messaging/src/hub.ts#L220-L230) - `keepRaw`, which each message, echo, status, reaction and send calls"
  - "[code://packages/messaging/src/channel.ts#L307-L322](../../../../packages/messaging/src/channel.ts#L307-L322) - `x-ahpd/messaging/raw`, gated as the thread on `x-ahpd-messages://` is"
  - "[code://packages/messaging/src/conversations-list.ts#L14-L23](../../../../packages/messaging/src/conversations-list.ts#L14-L23) - `canReadConversation`, the one check for the message and its payloads"
  - "[code://packages/messaging/src/contract.ts](../../../../packages/messaging/src/contract.ts) - `raw` on each inbound event, and on what `send` answers"
  - "[code://packages/whatsapp/src/webhook.ts#L50-L70](../../../../packages/whatsapp/src/webhook.ts#L50-L70) - `entryFor`, the webhook entry narrowed to one message or status"
  - "[code://packages/instagram/src/webhook.ts#L117-L120](../../../../packages/instagram/src/webhook.ts#L117-L120) - `entryFor`, the entry narrowed to one `messaging` item"
  - "[code://packages/instagram/src/driver.ts#L147](../../../../packages/instagram/src/driver.ts#L147) - the driver's send, which hands Meta's answer"
  - https://github.com/ahpio/ahpw - the web UI, whose inbox draws the raw view on branch `feat/inbox-raw`
---

## Goal

A message in the inbox has a raw view: what its platform exchanged for it, such as Meta's webhook entry and its ids.
A person who debugs a platform reads it beside the message.
Whoever may read the conversation may read it, and nobody else.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `rg "raw" packages/messaging/src` - the contract had `raw` on a message event, and the hub read none of it.
- `rg "raw" packages/whatsapp/src packages/instagram/src` - WhatsApp handed the message item; Instagram used `raw.story` for its own trigger.
- `rg "optionsSchema" packages/*/package.json` - messaging declared no options schema; `@ahpd/flow` and `@ahpd/tasks` show the shape.

### Runtime path

```
webhook -> entryFor(entry, item) -> runtime.ingest({ ..., raw }) -> keepRaw -> messaging-raw record
hub send -> driver.send -> { externalId, raw: Meta's answer } -> keepRaw -> messaging-raw record
client -> x-ahpd/messaging/raw { conversation, messageId } -> canReadConversation -> readRaw -> { messageId, entries }
```

### Gaps

- No payload was kept with a message, and no command read one.
- A webhook entry can batch other chats, and other numbers on WhatsApp.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Whoever can see the conversation sees its raw payloads, with the same check as the message, and no extra gate or UI-only hiding | Softov, 2026-12-28 | 01 |
| The view never rewrites the vendor payload; the vendor's webhook entry and the body of its send answer are kept, never request headers, tokens or URLs that carry one | Softov, 2026-12-28 | 01, 02 |
| The `raw` option: `keep` is `off`, `incoming` or `all`, `maxBytes` caps one payload, `maxAgeDays` drops payloads and keeps the message | Softov, 2026-12-28 | 01 |
| Defaults: `all`, 16 KiB, no age limit; a payload over the cap is kept cut and marked as cut | Softov, 2026-12-28 | 01 |
| Any platform hands `raw` with an event or a send answer; WhatsApp and Instagram hand it for messages, echoes, reactions and statuses | Softov, 2026-12-28 | 01, 02 |
| The payloads are read per message with `x-ahpd/messaging/raw`, and the thread does not carry them | Softov, 2026-12-28: "prefer fetching per message" | 01 |
| A webhook entry is kept narrowed to the item an event is about, with that item's contact, and the rest as sent | (defaulted: a batch holds other people's messages, which a reader of this one may not read) | 02 |
| A message keeps at most 20 payloads: its first and the latest after it | (defaulted: statuses and reactions in a group would grow one record without bound) | 01 |
| A cut payload is kept as its JSON text, cut at a character | (defaulted: a cut object is not JSON) | 01 |
| A message the reader may not read answers the same "not found" as a message that is not there | (defaulted: the answer does not say a message exists) | 01 |
| The echo of a message already held adds its payload to that message | (defaulted: the echo's ids are what an echo is debugged by) | 01 |
| A send in simulate mode hands no answer on WhatsApp, and the simulated answer on Instagram, which says `simulated` | (defaulted: each plugin's own simulate answer) | 02 |

## Proposed architecture

- **Data flow** - each payload is a `RawEntry` in one `messaging-raw` record per message, keyed by the message's id, which a retry keeps.
- **Event flow** - `keepRaw` runs after the message is saved, and a failure to keep a payload logs and never fails the message.
- **State flow** - `pruneRaw` drops old payloads at start and every hour; `readRaw` also filters by age.
- **Layer responsibilities** - `@ahpd/messaging`: the option, the record, the command · the platforms: the narrowed entry and the send answer · ahpw: the dialog.
- **Source-of-truth files** - [`code://packages/messaging/src/raw.ts`](../../../../packages/messaging/src/raw.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - Messaging keeps the raw payloads](task-01-messaging-keeps-raw-payloads.md) | done | - |
| [02 - WhatsApp and Instagram hand theirs](task-02-platforms-hand-raw-payloads.md) | done | 01 |

## Risks and tradeoffs

- A payload holds the contact's own words and ids, and the people who read the thread read them already.
- A webhook entry is narrowed, so a reader does not see the other items of Meta's batch.
- A `messaging-raw` record grows the store by up to 20 payloads of `maxBytes` each per message; `maxAgeDays` bounds it in time.

## Resume state

- **Done so far:** tasks 01 and 02, 2026-12-28.
- **Next action:** none.
- **Watch out for:** a platform plugin must narrow what it hands to one message, and hand no request or token.

## Final verification checklist

- [x] `packages/messaging/test/messaging-raw.test.ts` passes.
- [x] The messaging, WhatsApp, Instagram, flow and bot tests pass.
- [x] `pnpm typecheck` passes.
