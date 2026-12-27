---
title: An Instagram account is a connector that messages, publishes, moderates and reports
domain: plugin
status: built
priority: high
created: 2026-12-26
revalidated: 2026-12-26
requires:
  - plans/plugin/20261226-0913-messaging-plugins-share-sdk-helpers/plan.md
  - plans/plugin/20261226-0913-messaging-without-templates/plan.md
changes:
  - specs/messaging-and-flows.md
refs:
  - git://a2f882652 - the last commit that holds the problem a-whatsapp-action-reads-and-writes-any-local-path.md, which this plan fixed
  - git://64aee3813 - the last commit that holds the Instagram connector brief, .project/briefs/an-instagram-connector.md, the design this plan builds: tools, events, form, webhook, errors, phases
  - "[code://.project/research/instagram-platform-capabilities.md](../../../research/instagram-platform-capabilities.md) - what the Instagram API allows, with Meta's pages"
  - "[code://packages/whatsapp/src/plugin.ts](../../../../packages/whatsapp/src/plugin.ts) - the shape copied: one adapter, one signed route, one messaging driver"
  - "[code://packages/whatsapp/src/graph.ts](../../../../packages/whatsapp/src/graph.ts) - the Graph client copied and extended"
  - "[code://packages/whatsapp/src/views.ts](../../../../packages/whatsapp/src/views.ts) - the webhook activity view copied"
  - "[code://packages/tunnel-devtunnel/src/plugin.ts#L125-L173](../../../../packages/tunnel-devtunnel/src/plugin.ts#L125-L173) - a plugin that writes a refreshed token back with `x-ahpd/connectors/secret`"
  - "[code://packages/messaging/src/plugin.ts#L110-L118](../../../../packages/messaging/src/plugin.ts#L110-L118) - a plugin trigger type, the model for `instagram`"
  - npm://@activepieces/piece-instagram-business@1.1.6 - the reference for the actions, the publish loop and the error wording
---

## Goal

`@ahpd/instagram` connects one professional Instagram account per connector, on Unified Login, Instagram Login or Facebook Login.
An agent, a bot, a flow or a person talks to customers, moderates comments, reads insights and publishes posts.
No agent ever holds a token.
The plan also fixes the two WhatsApp problems the brief names, with the SDK helpers.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `rg "some\(\(one\) => verifyMetaSignature" packages/whatsapp` - the route took a body any connector signed.
- `rg "readFile|writeFile" packages/whatsapp/src/adapter.ts` - three actions read or wrote any path.
- `rg "x-ahpd/connectors/secret" packages` - the Dev Tunnels plugin is the one writer of a refreshed secret.
- `rg "registerTriggerType" packages` - the messaging and webhook plugins' trigger types.

### Runtime path

```
Meta -> POST /plugins/instagram -> signature of each named account's connectors -> seenIds (48h) -> 200
     -> messages, echoes -> @ahpd/messaging (driver) -> flow or bot
     -> comments, mentions, live comments -> instagram trigger
agent -> instagram_<action> -> adapter.run -> limiter -> Graph client (graph.instagram.com on Instagram Login, graph.facebook.com on the others)
agent -> instagram_publish_media -> publish job record -> container -> poll every 5 s -> media_publish -> publication_* event
```

### Gaps

- No Instagram plugin, and the messaging contract named one already.
- WhatsApp took a body any connector's secret signed, and read or wrote any path a model named.

## Answers

| What | Source | Task |
| --- | --- | --- |
| No `@ahpd/meta` package: the Meta parts are copied from WhatsApp and stay in each plugin, with no new dependency and no Meta SDK | Softov, 2026-12-26: "we can copy the code", "vendor specific stay. even if duplicated, not new dependency /meta for now" | 02 |
| Both setups in phase 1: `login` is `instagram` (default) or `facebook` with a `pageId` | Softov, 2026-12-26: "can we have both" | 02 |
| A pasted app id, app secret and token, kept after a redirect sign-in comes | Softov, 2026-12-26: "also the app key / token for manually testing" | 02 |
| An echo from the Instagram app is a takeover, set per connector by `echoTakeover`, default on | Softov, 2026-12-26: "configurable, default yes" | 02 |
| A comment stays out of the inbox: it is an event and tools, and a private reply moves it to the inbox | Softov, 2026-12-26: "ok as suggested" | 02 |
| Publishing asks like any write tool; a person may answer "always allow" | Softov, 2026-12-26: "like others tools it ask for permissions, if given it can publish. user can like always allow it if desired" | 03 |
| A non-JPEG image is refused with `media_rejected` for now; a converter comes later | Softov, 2026-12-26: "phase 1 refuse, convert latter, dont forget to leave a note" | 03 |
| A bot that may only read insights is narrowed by a toolset, once toolsets are built | Softov, 2026-12-26: "we have brief for a toolset, to be done" | - |
| A message that says the replies are automated is out of scope | Softov, 2026-12-26: "this is not related with this development step" | - |
| A WhatsApp change is taken only when the connector it names signed the body; changes for a connector that did not are dropped, and a body no named connector signed is `401` | Softov, 2026-12-26: fix it within this plan; the first candidate of the problem file | 01 |
| WhatsApp file access is a connector setting `files`: `any`, `session` or `folders`, with a `folders` list | Softov, 2026-12-26: make it configurable per connector | 01 |
| The default of WhatsApp's `files` is `session`; a connector that needs other paths sets `folders` or `any` | Softov, 2026-12-26: "ok" to the proposed `session` | 01 |
| The default of WhatsApp's `files` is `any`, today's behaviour, until Softov picks one | Softov, 2026-12-26: "has not decided the default: keep the DEFAULT = today's behaviour" | 01 |
| The Instagram plugin reads and writes local files only inside `call.files` | the Instagram connector brief at `git://64aee3813`, *Media* | 02, 03 |
| Unified Login now: `login: unified` on `graph.facebook.com` with a system user token and no Page, moved from the brief's *Later* phase by the coordinator | Softov, 2026-12-26: could not make the current setups work; Meta recommends unified login | 05 |
| A new connector's form starts on `unified`; a saved connector with no `login` stays `instagram` | the coordinator's task 05, 2026-12-26: "`unified` is the form DEFAULT for new connectors; a stored connector without `login` keeps behaving as `instagram`" | 05 |
| The Facebook Login extras are not offered on Unified Login until a live check shows Meta serves them there | (defaulted: Meta documents none of them for Unified Login) | 05 |
| `delete_media` and `delete_comment` are `destructive`, on the host's action effects merged from `feat/instagram-host` | (defaulted: lane A built action effects first) | 04 |
| The `HUMAN_AGENT` tag is refused for a call from an automation, a bot or a plugin | (defaulted: Meta allows it only for a person's reply) | 04 |
| `simulate_inbound` is offered and runs only on a connector in simulate mode, on Instagram and WhatsApp | Softov, 2026-12-27: "fix 1 and 4" | 06 |
| Only a webhook entry an App Secret signed sets the media origin; an unsigned entry of a simulate connector does not | Softov, 2026-12-27: "2 does not have the simulate problem anymore", once fix 1 is in | 06 |
| The media origin is `https://` and the request's `Host`, which the daemon checks against its own names; `X-Forwarded-Host` is never read, and a loopback `Host` gives no origin, so a connector behind a proxy that rewrites `Host` to localhost sets `publicUrl` | Softov, 2026-12-27: "yes" | 06 |
| The media route answers `HEAD` from the file's size and streams `GET` from disk | Softov, 2026-12-27: "fix 1 and 4" | 06 |

## Proposed architecture

- **Data flow** - the plugin keeps five collections: `instagram-accounts`, `instagram-seen`, `instagram-comments`, `instagram-publications` and `instagram-messages`.
  They hold the account facts and the last refresh, event ids for 48 hours, comments, publish jobs and messages.
- **Event flow** - the route answers `200` once the events are kept, and works on them after.
  Messaging events go to `@ahpd/messaging`, and the rest fire the `instagram` trigger.
- **State flow** - a publish job is `publishing`, `published` or `failed`.
  The plugin resumes a `publishing` job on start, and first checks the account's media for its container.
- **Layer responsibilities** - `@ahpd/instagram`: Graph client, adapter, route, driver, publisher · `@ahpd/messaging`: the inbox · `@ahpd/sdk`: the helpers · `@ahpd/whatsapp`: the two fixes.
- **Source-of-truth files** - `packages/instagram/src/`, [`code://packages/whatsapp/src/plugin.ts`](../../../../packages/whatsapp/src/plugin.ts), [`code://packages/whatsapp/src/adapter.ts`](../../../../packages/whatsapp/src/adapter.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - WhatsApp checks each connector and its files](task-01-whatsapp-checks-each-connector.md) | done | - |
| [02 - The Instagram plugin connects an account](task-02-the-instagram-plugin.md) | done | 01 |
| [03 - An Instagram connector publishes](task-03-an-instagram-connector-publishes.md) | done | 02 |
| [04 - Facebook Login extras](task-04-facebook-login-extras.md) | done | 03 |
| [05 - Unified Login](task-05-unified-login.md) | done | 04 |
| [06 - Simulation stays on simulate connectors, and served media is not read whole](task-06-review-fixes.md) | done | 05 |

## Risks and tradeoffs

- A WhatsApp connector keeps `files: any` until Softov sets the default - the setting is there, and the problem file stays `mitigated`.
- Meta's pages contradict themselves on the daily post limit - the plugin reads `content_publishing_limit` at run time.
- No live Meta check runs here - the checks wait in [the pending checks](../../../pending/instagram-connector-checks.md).

## Resume state

- **Done so far:** tasks 01 to 05, 2026-12-26; task 06, 2026-12-27. See [implemented.md](implemented.md) and [deferred.md](deferred.md).
- **Next action:** the live checks in [the pending checks](../../../pending/instagram-connector-checks.md).
- **Open questions:**
  1. The default of WhatsApp's `files` - proposed: `session`, which the Instagram plugin uses; kept `any` until Softov answers.
- **Watch out for:** the brief is covered, and deleted; `git://64aee3813` holds it.
  Never put a token in a tool's answer, an event or a log line.

## Final verification checklist

- [x] WhatsApp: a body signed by another connector's secret is refused for this connector; a path outside the allowed folders is refused.
- [x] Instagram: the unit tests of the brief's *Testing* pass with a fake Graph API.
- [x] `pnpm typecheck`, `pnpm build` and `pnpm test` pass.
