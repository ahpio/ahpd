---
title: Messaging, WhatsApp, and flows
status: current
covers:
  - packages/messaging/src/**
  - packages/whatsapp/src/**
  - packages/flow/src/**
  - packages/sdk/src/types/lists.ts
  - packages/sdk/src/plugins/validate.ts
refs:
  - "[code://packages/messaging/src/hub.ts](../../packages/messaging/src/hub.ts) - messaging hub, bridged conversations, takeover, handoff, and contact updates"
  - "[code://packages/messaging/src/contacts.ts](../../packages/messaging/src/contacts.ts) - contacts list and operations on x-ahpd-contacts"
  - "[code://packages/messaging/src/conversations-list.ts](../../packages/messaging/src/conversations-list.ts) - conversations list on x-ahpd-conversations"
  - "[code://packages/messaging/src/channel.ts](../../packages/messaging/src/channel.ts) - flat thread channel x-ahpd-messages and messaging RPC methods"
  - "[code://packages/messaging/src/tools.ts](../../packages/messaging/src/tools.ts) - host tools for replies, templates, reactions, handoffs, and contacts"
  - "[code://packages/whatsapp/src/adapter.ts](../../packages/whatsapp/src/adapter.ts) - WhatsApp Business Cloud API connector and MCP actions"
  - "[code://packages/whatsapp/src/webhook.ts](../../packages/whatsapp/src/webhook.ts) - signed Meta webhook ingestion and interactive choice parsing"
  - "[code://packages/flow/src/engine.ts](../../packages/flow/src/engine.ts) - deterministic flow runner, templates, matchers, and state persistence"
  - "[code://packages/flow/src/plugin.ts](../../packages/flow/src/plugin.ts) - flow agent provider, x-ahpd-flows list, and conversation listener"
  - "[code://packages/sdk/src/types/lists.ts](../../packages/sdk/src/types/lists.ts) - ListDisplay.placement for plugin list shortcut placement"
---

External messaging channels connect to `ahpd` through three decoupled plugins wired by SDK extension slots and host conversations.
`@ahpd/messaging` owns contacts (`contact:<id>`), bridged conversations, takeover, queues, flat inbox and thread channels, and host tools.
`@ahpd/whatsapp` contributes the WhatsApp Business Cloud API connector, signed webhook route, Graph API actions, and messaging platform driver.
`@ahpd/flow` runs deterministic YAML or JSON node graphs as a model-less agent provider and as a `flow:<id>` conversation participant.
`ListDisplay.placement` lets any plugin list declare whether its default shortcut appears in `primary`, `secondary`, or `manage`.

## Scenarios

### An inbound WhatsApp message reaches a conversation

WHEN Meta posts a signed webhook to `/plugins/whatsapp`
THEN `@ahpd/whatsapp` verifies the signature, normalizes text, media, reactions, receipts, and interactive replies, and forwards the event to `@ahpd/messaging`.
`@ahpd/messaging` upserts the `contact:<id>` record, opens or reuses the host conversation, and mirrors the turn with `ahpd.messaging` metadata.
Inbound media downloads run in a per-conversation queue so turn order stays intact when slow downloads race with later messages.

### A flow guides a conversation and persists contact variables

WHEN a `flow:<id>` participant speaks on a bridged conversation
THEN `@ahpd/flow` walks the YAML or JSON graph, renders `say` and `ask` prompts as native buttons or lists, and pauses on `ask` or `wait`.
WHEN an `ask` capture or `set` node writes a `contact.*` variable
THEN `@ahpd/flow` persists it onto the Contact record through `x-ahpd/messaging/contactSet`.
WHEN a human or bot takes over or hands off the conversation and later returns it to the same flow
THEN `responderChangedAt` and `speaks: 'observe'` reset the stale paused run and cancel pending timers so the flow restarts at `entry`.

### A human or bot transfers a conversation

WHEN a person posts in a bridged conversation or runs Take over, Assign, Release, or Close
THEN `@ahpd/messaging` updates the conversation mode, mutes or activates the responder participant, and stamps `responderChangedAt`.
WHEN a bot or agent calls `conversation_handoff` with a `team`, `person`, `flow`, or `bot` target
THEN the host transfers the conversation without asking for confirmation unless a deny or eligibility rule blocks it.

### A plugin list declares its shortcut placement

WHEN a plugin calls `registerList` with `display.placement` set to `primary`, `secondary`, or `manage`
THEN `@ahpd/sdk` validates the value and advertises it on `ahpd.channels`
AND clients place the list shortcut accordingly, defaulting to `secondary` when omitted.

## Known gaps

In bridged conversations, `@ahpd/flow` currently passes `ctx.tools: []` on the `conversation_message` listener path, so `call` nodes only run inside the `flow` agent provider.
See [Flows call tools in bridged conversations](../briefs/flows-call-tools-in-bridged-conversations.md) for this gap and deferred UI, toolset, and channel follow-ups.
