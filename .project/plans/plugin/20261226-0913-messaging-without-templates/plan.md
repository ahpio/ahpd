---
title: Messaging works on a platform with no templates
domain: plugin
status: built
priority: high
created: 2026-12-26
revalidated: 2026-12-26
refs:
  - git://64aee3813 - the commit that holds the Instagram connector brief this plan builds a part of
  - "[code://.project/briefs/an-instagram-connector.md](../../../briefs/an-instagram-connector.md) - *Changes to ahpd*, the row *Messaging without templates*, and *The webhook* on echoes"
  - "[code://packages/messaging/src/hub.ts#L245-L267](../../../../packages/messaging/src/hub.ts#L245-L267) - the window error, which now reads `window.template`, and the template refusal"
  - "[code://packages/messaging/src/hub.ts#L69-L94](../../../../packages/messaging/src/hub.ts#L69-L94) - `fitChoices`, which draws a `choices` message as the platform can"
  - "[code://packages/messaging/src/hub.ts#L816-L872](../../../../packages/messaging/src/hub.ts#L816-L872) - `ingestEcho`, the business's own reply from the vendor's app"
  - "[code://packages/messaging/src/contract.ts#L130-L156](../../../../packages/messaging/src/contract.ts#L130-L156) - the `echo` inbound event"
  - "[code://packages/flow/src/validate.ts#L127-L140](../../../../packages/flow/src/validate.ts#L127-L140) - the `quickReplies` menu of an ask node"
---

## Goal

`@ahpd/messaging` serves a platform that has a 24-hour window and no templates, as Instagram is.
A send outside the window says the window is closed, and a question goes out as quick replies.
A reply the business sends from the vendor's app is kept, and it can pause the bot.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `rg "quickReplies|capabilities\.choices" packages` - the contract declared `quickReplies`, and nothing read it.
- `rg "Send an approved template" packages/messaging` - the one window error, for every platform.
- `rg "is_echo|echo" packages/messaging packages/whatsapp` - nothing handled an echo.

### Runtime path

```
driver.send <- fitChoices(message, capabilities) <- sendStructured <- windowError or templateError
webhook echo -> runtime.ingest({ kind: 'echo', takeover }) -> ingestEcho -> outbound record, and claim as app:<platform>
```

### Gaps

- Every platform with a window was told to send a template.
- No `choices` message became quick replies.
- No inbound event carried a message the business sent from elsewhere.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A platform with `window.template: false` answers `window_closed` and names no template; a template send answers `unsupported` | Softov, 2026-12-26, the brief's *Messaging without templates* | 01 |
| An `auto` menu goes out as quick replies where the platform has them and they fit; more options than any form go as numbered text | [code://.project/briefs/an-instagram-connector.md](../../../briefs/an-instagram-connector.md) *Messaging* | 01 |
| An echo is an outbound message; with `takeover`, a flow or bot conversation passes to `app:<platform>` | Softov, 2026-12-26: echo takeover "configurable, default yes" | 01 |
| The platform plugin decides `takeover` per connector, and drops the echoes of its own sends | (defaulted: only the plugin knows its sends and its connector's setting) | 01 |
| An echo for a chat with no conversation is not kept | (defaulted: the platform's rules make the contact write first) | 01 |

## Proposed architecture

- **Data flow** - an echo is a `MessageRecord` with `direction: 'outbound'` and `sender: 'app:<platform>'`, deduplicated by its external id.
- **Event flow** - an echo is ingested in the chat's inbound queue, so it keeps its order with the contact's messages.
- **State flow** - a takeover is `claimConversation`, which sets `mode: 'person'` and tells the responder it left.
- **Layer responsibilities** - `@ahpd/messaging`: the window, the choices and the echo · `@ahpd/flow`: the `quickReplies` menu.
- **Source-of-truth files** - [`code://packages/messaging/src/hub.ts`](../../../../packages/messaging/src/hub.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - Messaging serves a platform with no templates](task-01-messaging-serves-no-template-platforms.md) | done | - |

## Risks and tradeoffs

- WhatsApp sees no change: it declares templates and no quick replies, and its driver already sent more than 10 options as numbered text.
- A takeover by `app:<platform>` waits for a person to release it from the inbox, as a takeover by a host person does.

## Resume state

- **Done so far:** task 01, 2026-12-26.
- **Next action:** none.
- **Watch out for:** a driver that wants an echo kept must not drop it as its own send.

## Final verification checklist

- [x] `packages/messaging/test/messaging-no-templates.test.ts` passes.
- [x] The messaging and flow tests pass.
