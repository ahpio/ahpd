---
title: Messaging, WhatsApp, and flows
status: current
covers:
  - packages/messaging/src/**
  - packages/whatsapp/src/**
  - packages/flow/src/**
  - packages/sdk/src/types/lists.ts
  - packages/sdk/src/plugins/validate.ts
  - packages/flow/examples/**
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
  - "[code://packages/flow/examples/README.md](../../packages/flow/examples/README.md) - the flow structure: node types, options, matchers, menu, variables and tools"
  - "[code://packages/sdk/src/plugins/plugins.ts](../../packages/sdk/src/plugins/plugins.ts) - PluginHost.toolsFor, the sessionless tools for whom an owner acts"
  - "[code://packages/flow/src/schema.ts](../../packages/flow/src/schema.ts) - the flow form's schema, node fields by type"
---

External messaging channels connect to `ahpd` through decoupled plugins wired by SDK extension slots (`messaging.platform`, `messaging.responder`, and `bot.postTarget`).
`@ahpd/messaging` owns contacts (`contact:<id>`), bridged conversations (`conversation://<id>`), takeover, queues, flat inbox and thread channels, and host tools without creating a duplicate AHP `conversation` session.
`@ahpd/whatsapp` contributes the WhatsApp Business Cloud API connector, signed webhook route, Graph API actions, and messaging platform driver.
`@ahpd/flow` runs deterministic YAML or JSON node graphs as a model-less agent provider and as a `messaging.responder` contributor.
It also handles `flow:<id>` participants in native host conversations.
`@ahpd/bot` contributes a `messaging.responder` handler that debounces inbound messages and wakes the bot's private session so `post_message({ chat: 'conversation://<id>' })` replies directly through `bot.postTarget`.
`ListDisplay.placement` lets any plugin list declare whether its default shortcut appears in `primary`, `secondary`, or `manage`.

## Scenarios

### An inbound WhatsApp message reaches a conversation

WHEN Meta posts a signed webhook to `/plugins/whatsapp`
THEN `@ahpd/whatsapp` verifies the signature, normalizes text, media, reactions, receipts, and interactive replies, and forwards the event to `@ahpd/messaging`.
`@ahpd/messaging` upserts the `contact:<id>` record, saves the conversation and message, and publishes updates on `x-ahpd-conversations://` and `x-ahpd-messages://<id>`.
It then dispatches the event to the active `messaging.responder` contributor.
Inbound media downloads run in a per-conversation queue so message order stays intact when slow downloads race with later messages.

### A flow guides a conversation and persists contact variables

WHEN a conversation is in `flow` mode with responder `flow://<id>`
THEN `@ahpd/messaging` dispatches inbound messages to `@ahpd/flow` through `messaging.responder`.
`@ahpd/flow` sends `say` and `ask` prompts as native buttons or lists and pauses on `ask` or `wait`.
WHEN an `ask` capture or `set` node writes a `contact.*` variable
THEN `@ahpd/flow` persists it onto the Contact record through `event.setContactVars`.
WHEN a human or bot takes over or hands off the conversation and later returns it to the same flow
THEN `onLeave` and `responderChangedAt` reset the stale paused run and cancel pending timers so the flow restarts at `entry`.
A run is stale when it started before `responderChangedAt`, even if it saved later.
WHEN a message arrives while a flow is paused on `wait`
THEN `@ahpd/flow` keeps the wait and does not restart its timer.
WHEN the daemon restarted during a `wait`
THEN the next message continues the run if the wait is due, or sets a timer for the time that remains.
WHEN a node has no `next`, or a picked option or capture has no `next`
THEN the run ends and does not restart at `entry`.

### A flow follows Controllr's node structure

A flow's nodes, options, matchers and `menu` follow Controllr's `messenger_flow` schema, as [`code://packages/flow/examples/README.md`](../../packages/flow/examples/README.md) describes.
The earlier spellings (`call` with `input`, `capture`, a `set` map, `target`, `say` on a handoff, a matcher's `kind` and `value`) still load.
WHEN an answer arrives at an `ask`
THEN the tapped key wins, then a typed number or label of a shown option, then the first option whose `when` holds and whose matcher hits.
WHEN an `ask` is reached or asked again more often than its `attempts`
THEN `on_max` fires; a menu pick resets the count and a capture keeps it.
WHEN a client draws the Flows list's create or edit form
THEN the `flow` kind's schema shows each node the fields of its `type`, through `allOf` with `if`/`then`, and each matcher those of its own `type`.
WHEN a run reaches a node with `tags`
THEN `@ahpd/flow` applies them to the contact through `event.setContactTags`, and `-label` removes a tag.

### A flow runs tools in a bridged conversation

WHEN a flow in a bridged conversation reaches a `tool` node
THEN `@ahpd/flow` runs it from `PluginHost.toolsFor`, the list `/mcp` offers whom the work acts for.
That is the owner of the conversation's connector, else the flow's `owner`; a connector the host owns acts as the plugin, which is the host.
WHEN neither names anyone the host answers for, such as a `team:` owner on a host with a users directory
THEN the flow has no tools, and a `tool` node takes its `on_error`.

### A human or bot replies or transfers a conversation

WHEN a person sends a message through `x-ahpd/messaging/send` or `x-ahpd/messaging/sendMedia` or runs Take over, Assign, Release, or Close
THEN `@ahpd/messaging` updates the conversation mode, invokes `onLeave` on any replaced responder, and stamps `responderChangedAt`.
WHEN a bot replies with `post_message` and `chat` set to `conversation://<id>`
THEN `@ahpd/bot` delegates to the `bot.postTarget` contributor in `@ahpd/messaging`, which verifies the bot is the active responder and sends the message through the platform driver.
WHEN a bot or agent calls `conversation_handoff` with a `team`, `person`, `flow`, or `bot` target
THEN the host transfers the conversation without asking for confirmation unless a deny or eligibility rule blocks it.

### A plugin list declares its shortcut placement

WHEN a plugin calls `registerList` with `display.placement` set to `primary`, `secondary`, or `manage`
THEN `@ahpd/sdk` validates the value and advertises it on `ahpd.channels`
AND clients place the list shortcut accordingly, defaulting to `secondary` when omitted.

## Known gaps

A conversation whose connector a team owns runs its flow's tools only as the flow's `owner`, because a team's grants are not one person's.
See [Flows call tools in bridged conversations](../briefs/flows-call-tools-in-bridged-conversations.md) for the deferred UI, toolset, and channel follow-ups.
