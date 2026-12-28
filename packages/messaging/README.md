# @ahpd/messaging

[![npm](https://img.shields.io/npm/v/%40ahpd%2Fmessaging)](https://www.npmjs.com/package/@ahpd/messaging)
[![CI](https://github.com/ahpio/ahpd/actions/workflows/ci.yml/badge.svg)](https://github.com/ahpio/ahpd/actions/workflows/ci.yml)
![license MIT](https://img.shields.io/badge/license-MIT-blue)
![node >=22](https://img.shields.io/badge/node-%3E%3D22-5fa04e)
![Agent Host Protocol 1.1.0](https://img.shields.io/badge/AHP-1.1.0-0b7285)

[ahpio.com](https://ahpio.com) · [Docs](https://ahpio.github.io/ahpd/)

Messaging for the [`@ahpd/server`](https://www.npmjs.com/package/@ahpd/server) daemon. Contacts write on WhatsApp, Instagram and other platforms, and a flow, a bot or a person answers them from one inbox. This plugin keeps the contacts, the conversations and their messages. A platform plugin, such as [`@ahpd/whatsapp`](https://www.npmjs.com/package/@ahpd/whatsapp) or [`@ahpd/instagram`](https://www.npmjs.com/package/@ahpd/instagram), connects a platform to it.

Part of [ahpd](https://github.com/ahpio/ahpd). The source is in [`packages/messaging`](https://github.com/ahpio/ahpd/tree/main/packages/messaging).

## Install

```bash
ahpd plugin install @ahpd/messaging
ahpd restart
```

Update, remove and one-run flags such as `--plugin` are in [Plugins](https://github.com/ahpio/ahpd/blob/main/docs/server/PLUGINS.md).

Install a platform plugin, and [`@ahpd/flow`](https://www.npmjs.com/package/@ahpd/flow) or [`@ahpd/bot`](https://www.npmjs.com/package/@ahpd/bot) to answer:

```json
{ "plugins": [{ "name": "@ahpd/messaging" }, { "name": "@ahpd/whatsapp" }, { "name": "@ahpd/flow" }] }
```

Each platform is one more plugin, and its contacts land in the same inbox:

```json
{ "plugins": [{ "name": "@ahpd/messaging" }, { "name": "@ahpd/whatsapp" }, { "name": "@ahpd/instagram" }, { "name": "@ahpd/flow" }] }
```

## Options

| Option | Default | What it does |
| --- | --- | --- |
| `linkCodeTtlSeconds` | `600` | Seconds a code to link a person's phone stays valid |
| `defaultResponder` | none | The responder of a connector that names none, such as `flow://welcome` |
| `raw.keep` | `all` | Which payloads each message keeps for its raw view: `off`, `incoming` or `all` |
| `raw.maxBytes` | `16384` | The most bytes one payload keeps, as JSON |
| `raw.maxAgeDays` | none | Days a payload is kept. Kept forever when unset |

```json
{ "plugins": [{ "name": "@ahpd/messaging", "options": { "raw": { "keep": "incoming", "maxAgeDays": 30 } } }] }
```

## Conversations

Each contact on each connector has one conversation, `conversation://<id>`. A conversation is in one mode at a time:

| Mode | Who answers |
| --- | --- |
| `flow` | A flow, such as `flow://welcome` |
| `bot` | A bot, such as `bot://support` |
| `waiting` | Nobody yet: the conversation waits in a team's queue, or the general one |
| `person` | The person who took it over, such as `user:ana` |
| `closed` | Nobody. The contact's next message opens it again, to the connector's `responder` |

A new conversation goes to the `responder` its connector names. A person takes a conversation over, assigns it, releases it to a flow, a bot or a queue, or closes it, from the inbox. A flow or a bot hands it over with the `conversation_handoff` tool. A flow can close it, or put it in the queue, when it ends: see `onEnd` in `@ahpd/flow`.

A conversation is seen by the owner of its connector. A connector a team owns shows its conversations to the team's members.

## Lists and channels

| | |
| --- | --- |
| `x-ahpd-contacts://` | The contacts, with their vars and tags |
| `x-ahpd-conversations://` | The inbox: each conversation, its mode and who has it |
| `x-ahpd-messages://<id>` | One conversation's messages, and what can be done to them |

## Tools

| Tool | What it does |
| --- | --- |
| `message_reply` | Sends a text, choices, media or a location to a conversation, inside the platform's window |
| `message_template` | Sends an approved template, also outside the window |
| `message_react` | Sends or clears a reaction to a message |
| `conversation_handoff` | Hands a conversation to a team, a person, a bot or a flow |
| `conversation_messages` | Reads a conversation's recent messages |
| `contact_set` | Sets a contact's vars and tags |

WhatsApp lets a business send free text only for 24 hours after the contact's last message. Outside that window, `message_reply` refuses, and `message_template` sends.
Instagram has the same 24-hour window and no templates. Outside it, `message_reply` refuses with `window_closed`, and `message_template` refuses with `unsupported`. The contact has to write again.

A question with choices goes out as the platform draws it.
That is quick replies where the platform has them and the options fit, else buttons or a list. More options than the platform draws go out as numbered text.

A reply the business sends from the vendor's own app, such as the Instagram app, comes back as an echo. Messaging keeps it as an outbound message from `app:<platform>`. When the platform plugin asks, the echo is also a takeover.
A conversation a flow or a bot answers then passes to `app:<platform>`, and the flow or the bot stops answering. A person releases it from the inbox.

## The raw view of a message

Each message keeps what its platform exchanged for it, to debug with.
For an incoming message, that is the webhook entry that carried it, with its ids.
Its statuses, reactions and echoes add theirs, and the answer to a send adds its body.
A webhook entry is kept narrowed to the one message it is about, and the rest of it as the platform sent it.
One entry can hold other people's messages, which a reader of this one may not see.

`raw.keep` says which payloads are kept. `incoming` keeps what the platform sends, and `all` also keeps the answers to sends.
A payload over `raw.maxBytes` is kept cut, as its JSON text, and marked `cut`.
`raw.maxAgeDays` drops payloads older than that, and the message stays.
A payload is never rewritten, and no request header, token or URL that carries one is kept.

`x-ahpd/messaging/raw` reads them, with `{ conversation, messageId }`, and answers `{ messageId, entries }`.
Each entry has `at`, `direction` (`incoming` or `outgoing`), `event` (`message`, `echo`, `status`, `reaction` or `send`) and `bytes`.
It has `payload` as the platform sent it, or `text` and `cut: true` when it was cut.
A message with none kept answers no entries.
Whoever may read the conversation may read its payloads, and to anyone else the message is not found.
The thread on `x-ahpd-messages://<id>` does not carry them, so it stays small.

A platform plugin hands a payload as `raw` on a `message`, `echo`, `status` or `reaction` event, and as `raw` in what `send` answers.

## Automations

The `messaging` trigger fires when a message arrives (`message`) and when a conversation goes to a waiting queue (`waiting`).

## Responders

A plugin answers conversations by contributing a responder to the `messaging.responder` slot, as `@ahpd/flow` and `@ahpd/bot` do. The responder gets each message of the conversations in its mode, with the contact and the recent messages, and calls back to send, hand over, set the contact's vars and tags, or close the conversation. Once the platforms have started, the plugin wakes each responder for each conversation it has, with no message, so the responder can pick up a timer that a restart dropped.

## Linked persons

A host person can link their own phone: `x-ahpd/messaging/link` gives a code, and the person sends it from the phone. Their messages then go to a conversation of their own, and they get tool approval prompts there.

## License

MIT © Softov
