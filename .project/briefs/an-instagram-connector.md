---
title: An Instagram account is a connector that messages, publishes, moderates and reports
created: 2026-12-26
refs:
  - git://7b3ce808b - the commit of ahpd the facts were checked at
  - "[code://.project/research/instagram-platform-capabilities.md](../research/instagram-platform-capabilities.md) - what the Instagram API allows, with Meta's pages, the capability matrix and the ways compared"
  - "[code://packages/whatsapp/src/plugin.ts#L45-L278](../../packages/whatsapp/src/plugin.ts#L45-L278) - the shape to copy: one adapter, one signed webhook route, one messaging driver"
  - "[code://packages/whatsapp/src/plugin.ts#L152](../../packages/whatsapp/src/plugin.ts#L152) - a webhook passes when any connector's app secret signs it"
  - "[code://packages/whatsapp/src/adapter.ts#L818](../../packages/whatsapp/src/adapter.ts#L818) - `send_file` reads any local path the model names"
  - "[code://packages/whatsapp/src/adapter.ts#L1082](../../packages/whatsapp/src/adapter.ts#L1082) - `download_media` writes to any path the model names"
  - "[code://packages/messaging/src/contract.ts#L1-L35](../../packages/messaging/src/contract.ts#L1-L35) - the platform contract, which already names `@ahpd/instagram` and declares `quickReplies`"
  - "[code://packages/messaging/src/hub.ts#L216-L223](../../packages/messaging/src/hub.ts#L216-L223) - the window error, which tells the sender to use a template"
  - "[code://packages/sdk/src/types/connectors.ts#L431-L523](../../packages/sdk/src/types/connectors.ts#L431-L523) - `Adapter`, `SignIn` and `ActionCall`"
  - "[code://packages/sdk/src/connectors/actions.ts#L133](../../packages/sdk/src/connectors/actions.ts#L133) - every action tool is `readOnlyHint: false`"
  - "[code://packages/sdk/src/host/tooling.ts#L3532-L3536](../../packages/sdk/src/host/tooling.ts#L3532-L3536) - sessionless action tools are added after the ask-every-time check"
  - "[code://packages/sdk/src/connectors/channel.ts#L71-L77](../../packages/sdk/src/connectors/channel.ts#L71-L77) - `x-ahpd/connectors/secret`, which writes a refreshed token back to the vault"
  - "[code://packages/tunnel-devtunnel/src/plugin.ts#L125-L173](../../packages/tunnel-devtunnel/src/plugin.ts#L125-L173) - the plugin that already refreshes a token and writes it back"
  - "[code://packages/messaging/src/plugin.ts#L110-L118](../../packages/messaging/src/plugin.ts#L110-L118) - a plugin trigger type, the model for the `instagram` one"
  - "[code://docs/plugins/PLUGINS.md#L1110-L1152](../../docs/plugins/PLUGINS.md#L1110-L1152) - an action offered as a tool, its name and its bindings"
  - "[code://.project/ideas/connectors-come-from-activepieces-pieces.md](../ideas/connectors-come-from-activepieces-pieces.md) - the earlier idea to reach Instagram through Activepieces"
  - "[code://.project/briefs/tool-policy.md](tool-policy.md) - the proposed `tool` policy kind, not built"
  - "[code://.project/briefs/toolsets-for-bots-and-sessions.md](toolsets-for-bots-and-sessions.md) - toolsets, which narrow what a bot may call, not built"
  - "[code://.project/briefs/the-host-keeps-an-audit-of-what-was-done.md](the-host-keeps-an-audit-of-what-was-done.md) - the host's audit store, which keeps each action call"
  - npm://@activepieces/piece-instagram-business@1.1.6 - the code reference for the actions and the publish loop
  - https://developers.facebook.com/docs/instagram-platform/overview - the three setups
---

# An Instagram account is a connector that messages, publishes, moderates and reports

Softov wants an `@ahpd/instagram` plugin, modelled on `@ahpd/whatsapp`, that is more than a second inbox.
An agent, a bot, an automation or a person should talk to customers, publish posts, moderate comments and read insights for each connected account.
Each account is its own connector, so two accounts serve two teams or two bots.
ahpd's grants decide who may do what, a sensitive act can wait for a person, and no agent ever holds an Instagram token.

## What others do

- **Activepieces** ships `@activepieces/piece-instagram-business@1.1.6` (npm, 2026-12-11).
  It uses Facebook Login with 11 scopes and finds the account through `/me/accounts`.
  It has 26 actions over the profile, media, stories, comments, private replies, conversations and messages.
  It also publishes photos, reels, stories and carousels, deletes media, and reads insights and the publishing limit.
  A publish makes a container, polls `status_code` every 5 seconds for at most 5 minutes, then publishes.
  A list follows `paging.cursors.after` only while `paging.next` is set.
  Its errors say what to do next, such as "The media URL may not be publicly reachable".
  It has no webhook trigger, so nothing reacts to a message or a comment.
  This brief takes its action list, its publish loop and its error wording as the reference.
- **Meta's Business Suite** keeps drafts and schedules posts on Meta's side. The API exposes neither, so a scheduler, such as Activepieces' or ahpd's, keeps the post and publishes it at the time.
- **Meta's conversation routing** lets the Business Suite inbox be the default app.
  It passes a thread to another app on request.
  ahpd's takeover follows the same idea for its own bots and flows.

## What ahpd has today

- `@ahpd/whatsapp` is one adapter, `whatsapp`, with 25 actions, one route at `/plugins/whatsapp` and one `messaging.platform` driver.
  Its connector keeps the token, the app secret and the verify token, each marked secret.
- The webhook route accepts a delivery that any connector's app secret signs, at [`code://packages/whatsapp/src/plugin.ts#L152`](../../packages/whatsapp/src/plugin.ts#L152).
  A team with its own Meta app could sign a delivery that names another team's number.
- WhatsApp's `send_file` and `upload_media` read any local path, and `download_media` writes to any path the model names.
- The messaging contract already names `@ahpd/instagram`, and it declares `choices.quickReplies`, which nothing reads yet.
- The messaging hub refuses a send outside the window with "Send an approved template", which Instagram does not have.
- An `action` capability becomes the host tool `<adapter>_<action>`, offered only to a session that binds a connector of the adapter.
  Every call checks the binding, the action and the caller's right to read the connector.
  So `instagram` and `publish_media` give the tool `instagram_publish_media`.
- Every action tool says `readOnlyHint: false`, and a `Capability` has no field that says read, write or destructive.
- A permission rule can `allow`, `deny` or `ask` one tool by its name, `host/instagram_publish_media`, for a session, a person or the host.
  The operator's `eligibleForAutoApproval: false` makes one tool ask every time.
- A tool that a flow or `/mcp` calls through `toolsFor` skips the ask-every-time check, at [`code://packages/sdk/src/host/tooling.ts#L3532-L3536`](../../packages/sdk/src/host/tooling.ts#L3532-L3536).
- `ActionCall` carries `files` and `setContent`, and nothing about who called, from which session or chat.
- Nothing keeps a record of an action call. A failure raises an alert on the connector row, which clears on the next success.
- `signIn` has a pasted code and a device code. It has no redirect flow, and Instagram's sign-in is a redirect. The Activepieces plan deferred OAuth2 for the same reason.
- A plugin writes a refreshed secret back with `x-ahpd/connectors/secret`, as the Dev Tunnels plugin does. It cannot write a field that is not secret.
- A plugin offers trigger types with `registerTriggerType`, and `fireTrigger(type, event, data, owner)` wakes only the automations that may read that owner's connector.
- An automation's run starts or continues a session with text. No automation target calls a connector action without a session.
- A bot names its connectors by alias in its record. Its calls are checked against the person it acts for.
- A conversation's responder is a flow or a bot, and a handoff goes to a team, a person, a flow or a bot.
  A flow cannot hand a conversation to a plain agent session yet.
  Softov, 2026-12-26: it is missing and will come later, so a design may count on it arriving, but not before it does.

## Who writes

- The working tree has uncommitted changes in `packages/agent-claude` only. This change does not touch it.
- `packages/whatsapp`, `packages/messaging` and `packages/flow` have no other open branch in this repository at `7b3ce808b`.
- ahpw draws connector forms, views and the inbox. A new adapter needs nothing there, unless a redirect sign-in is added. Then ahpw draws its button, as it draws the other two flows.

## The change

### The plugin

- A new package, `packages/instagram`, published as `@ahpd/instagram`, registers one adapter, `instagram`.
- One connector is one professional Instagram account. Two accounts are two connectors, each with its own owner.
- The plugin has five parts, each in its own file:
  - `graph.ts`, a thin `fetch` client for both hosts, with the error and rate-limit mapping in *Errors and limits*.
  - `adapter.ts`, the form, `open`, `check` and `run`, with one module per action group.
  - `webhook.ts`, the route at `/plugins/instagram`.
  - `driver.ts`, the `messaging.platform` driver.
  - `publisher.ts`, the publish job: the container, its polling and the recovery after a crash.
- It uses no Instagram SDK. The calls are the ones the research lists, at Graph API v27.0 by default.
- It depends on no new package. The Meta parts, the handshake, the signature and the Graph errors, are copied from `@ahpd/whatsapp` and stay in each plugin.
  Only parts that every messaging plugin needs, with no vendor in them, move to the SDK, as *Messaging helpers in the SDK* says.

### Setups and capability discovery

- A connector names its setup in `login`: `instagram` (Instagram Login, the default) or `facebook` (Facebook Login). Both come in phase 1.
  Softov, 2026-12-26: "can we have both".
  Unified Login waits until Meta's BISU token management is tested.
- `check` reads the account (`id`, `user_id`, `username`, `account_type`) and the permissions the token holds.
  It writes the account's facts to the connector's view and to the plugin's own record of the connector.
- Each action declares its setup and its permission.
  An action the connector cannot run answers `unsupported`, with the setup or the permission it needs.
  With *Per-connector actions* built, the host does not offer it at all.
- One account has one connector on a host. A put that names an account another connector already serves is refused, so the webhook never ingests one message twice.
- A bot that may only read insights is narrowed by a toolset, such as one that holds `instagram_get_*_insights`, as [Toolsets for bots and sessions](toolsets-for-bots-and-sessions.md) says.
  Softov, 2026-12-26: "we have brief for a toolset, to be done".

### The connector form

| Field | Kept | What it is |
| --- | --- | --- |
| `login` | record | `instagram` or `facebook` |
| `accountId` | record | The Instagram account id. `check` fills it when empty |
| `pageId` | record | The Facebook Page id, on Facebook Login only |
| `token` | vault | The access token. The plugin refreshes it |
| `appId` | record | The Meta app id, for the sign-in and the token exchange |
| `appSecret` | vault | The Meta app secret. It signs each webhook and the token exchange |
| `verifyToken` | vault | The word Meta sends to verify the webhook URL |
| `responder` | record | Who answers a new conversation: `flow://<id>` or `bot://<slug>` |
| `allowPersons` | record | Whether host persons link their Instagram account. Default `true` |
| `echoTakeover` | record | Whether a reply from the Instagram app pauses the bot or the flow, as a takeover. Default `true` |
| `graphVersion` | record | The Graph API version. Default `v27.0` |
| `simulate` | record | Send nothing to Meta and keep what would be sent |

### Sign-in and tokens

- **A pasted token**, from phase 1 on and kept after the sign-in comes, for manual tests.
  A person pastes the app id, the app secret and a token from the App Dashboard's "Generate token" or from their own app.
  `check` exchanges a one-hour token for a 60-day one, with the app secret.
  Softov, 2026-12-26: "also the app key / token for manually testing".
- **A redirect sign-in**, in phase 2, as *Changes to ahpd* says. The person signs in on Instagram or Facebook, and the host keeps the token.
- The plugin refreshes an Instagram Login token when it is between 24 hours and 50 days old, and at each open past that age.
  It writes the new token with `x-ahpd/connectors/secret` before it uses it, as the Dev Tunnels plugin does.
  It keeps the time of the last refresh in its own record collection, because a field that is not secret cannot be written back.
- A refresh that fails raises an alert on the connector and fires `token_expiring` when fewer than 7 days remain.
- A Facebook Login Page token does not expire. `check` reports when Meta has invalidated it.
- A token is never in a tool's input, its answer, an event's data, a log line or an error.

### The webhook

- One route, `/plugins/instagram`, serves every connector, because one Meta app has one callback URL for many accounts.
- The route reads each `entry[].id`, finds the connectors of that account, and checks the signature with **their** app secrets only.
  A delivery that no matching connector's secret signs is refused with `401`, and the view shows it, as WhatsApp's does.
- The route answers `200` once the events are kept, and works on them after the answer, so Meta's retries stay rare.
- Each event is kept by its id (`mid`, comment id, or a hash of the change) for 48 hours, longer than Meta's 36-hour retry. A second delivery of one id is dropped.
- `open` subscribes the account with `subscribed_apps` for every field its token allows, and `check` reports a missing subscription.
- What arrives goes to one of two places:
  - Messages, postbacks, reactions, seen receipts, story replies, story mentions and echoes go to `@ahpd/messaging`.
  - Comments, mentions and live comments go to the plugin's comment records and fire an `instagram` trigger.
- An echo is a message the account sent.
  An echo the plugin did not send is a person answering from the Instagram app.
  Messaging records it as outbound. With `echoTakeover`, the default, it is also a takeover, and the bot or the flow stops answering.
  Softov, 2026-12-26: "configurable, default yes".
- A `standby` or `messaging_handover` event means Meta's inbox holds the thread. The plugin does not answer until the thread passes back.

### Messaging

The driver declares:

| Capability | Value |
| --- | --- |
| `window` | `{ hours: 24, template: false }` |
| `choices` | `{ buttons: 3, quickReplies: 13 }`. A flow's question goes out as quick replies; more than 13 options go as numbered text |
| `groups` | none |
| `edit`, `delete` | `false` |
| `reactions`, `typing` | `true` |
| `media` | `image`, `audio`, `video`, `document` (a document must be a PDF) |

- `chatId` is the sender's IGSID. The contact's name and username come from the user profile API, once, when the conversation opens.
- `send_private_reply` answers a comment in the inbox, and the person's answer opens the conversation.
- A comment stays out of the inbox. It is an event and a set of tools, and a private reply moves it to the inbox. Softov, 2026-12-26: "ok as suggested".

### Publishing and schedules

- `publish_media` publishes, as any write tool acts: the host asks the person, as its permission rules say, and a person may answer "always allow".
  Softov, 2026-12-26: "like others tools it ask for permissions, if given it can publish. user can like always allow it if desired".
  The question shows the tool's input, so the person sees the caption and the media before the post.
- The plugin keeps no drafts and no approval state of its own.
- A **publish job** is a record the plugin keeps in `host.records('instagram-publications')`, only to finish and recover a publish.
  It holds the connector, the input, the caller, the container id and a state: `publishing`, `published` or `failed`.
- A post at a later time is a scheduled tool call, as *A scheduled tool call* says. The plugin has no timer of its own.
  Softov, 2026-12-26: "having a schedule for actions/tools is a good thing to have".
- A publish follows the Activepieces loop: create the container, poll `status_code` every 5 seconds for at most 5 minutes, then `media_publish`.
  The container id is written to the record before `media_publish`. After a crash, the plugin checks the account's latest media for that container before it publishes again, so one publication never posts twice.
- A video container still `IN_PROGRESS` after 5 minutes stays `publishing`.
  The loop polls it again each minute, for up to 24 hours.
- A publish fires `publication_published` or `publication_failed`.
- Before a publish, the plugin reads `content_publishing_limit` and answers `quota_exhausted` when no post remains.
- A recurring post with fixed content is a scheduled tool call on a cron schedule. A post an agent writes each time is an automation that starts a session.

### Media

- Meta fetches post media from a public URL. ahpd is already public for the webhook, so the plugin serves the file itself:
  `/plugins/instagram/media/<token>`, a random token per file, valid until the container is `FINISHED` or 24 hours pass.
- A media input is one of: a public `https:` URL, an attachment of the calling session in `call.files`, or a message's media id.
  A path outside `call.files` is refused. The plugin never reads or writes another local path, unlike WhatsApp's `send_file` and `download_media`.
- An image that is not JPEG is refused with `media_rejected` in phase 1. The message says to send a JPEG.
  Softov, 2026-12-26: "phase 1 refuse, convert latter, dont forget to leave a note".
  **Note for later:** a converter to JPEG is phase 3 work, listed in *Phases*. The refusal's code keeps a comment that names this brief.
- A DM attachment uses the attachment upload API where the setup has it, else the same served URL.

### Approval, permissions and audit

- **Read and write are separate tools.** Each action is one tool, so a permission rule can allow `host/instagram_list_comments` and ask for `host/instagram_delete_comment`.
- Each action declares its effect: `read`, `write` or `destructive`. With *Action effects* built, the host turns it into the tool's hints and into a default `ask` for `destructive`.
- **A bot acts through its binding.** A bot reaches only the connectors in its record's `connectors`.
  Each call is checked against the person it acts for.
  An owner narrows a bot with a toolset, once toolsets are built.
- **Publishing asks like any write tool**, through *Publishing and schedules*.
- **Every call is kept** in the host's audit store, as [The host keeps an audit of what was done](the-host-keeps-an-audit-of-what-was-done.md) says. The plugin keeps no audit of its own.
  The plugin adds the ids a call touched, such as a comment id or a media id. It adds no message text and no token.
  The connector's view lists its last 50 records.

### Errors and limits

- Every action answers a structured result, and a failure throws an error whose message starts with a code:

| Code | When |
| --- | --- |
| `unsupported` | The setup or the token cannot do it. The message names what is needed |
| `permission_missing` | Meta refused for a missing permission (`10`, `200`) |
| `window_closed` | A message outside the 24-hour window (`10/2534022`) |
| `rate_limited` | `4`, `17`, `32`, `613`, `80002`, or the plugin's own limiter. The message gives the minutes to wait |
| `quota_exhausted` | No post remains in the daily limit (`9/2207042`) |
| `media_rejected` | Meta refused the media, with Meta's reason |
| `not_found` | The media, the comment or the message does not exist, or is older than the API keeps |
| `token_invalid` | The token expired or was revoked. The connector shows an alert |

- Each connector keeps a limiter for the limits in *Rate limits* of the research note.
  Examples are 100 sends a second, 2 conversation reads a second and 750 private replies an hour.
- The client reads `X-Business-Use-Case-Usage` on each answer and slows down above 80 percent.
- A `GET` that fails with a limit or a `5xx` is retried twice, with backoff. A `POST` or `DELETE` is never retried by the client; the publish job has its own recovery.
- A list answers `{ items, next }`, and a call takes `next` to read the next page.

### Tools

Each action is the tool `instagram_<name>`. "Setup" is where it works: `IG` is Instagram Login and `FB` is Facebook Login.

| Group | Name | Effect | Setup | What it does |
| --- | --- | --- | --- | --- |
| account | `get_account` | read | IG, FB | The profile, the setup, the permissions held and the groups served |
| account | `get_publishing_limit` | read | IG, FB | The posts left today |
| messaging | `send_message` | write | IG, FB | Text, with optional quick replies and a message to reply to |
| messaging | `send_media` | write | IG, FB | Images (up to 10), audio, video or a PDF |
| messaging | `send_private_reply` | write | IG, FB | Answer one comment in the commenter's inbox |
| messaging | `react_to_message` | write | IG, FB | React to or unreact a message |
| messaging | `mark_seen` | write | IG, FB | Mark seen, and optionally show typing |
| messaging | `list_conversations` | read | IG, FB | The account's threads, with the profile of each |
| messaging | `read_conversation` | read | IG, FB | The stored messages, and Meta's 20 latest |
| messaging | `get_user_profile` | read | IG, FB | Name, username and follow flags of a person who wrote |
| messaging | `set_ice_breakers` | write | IG, FB | Set or remove up to 4 starter questions |
| messaging | `simulate_inbound` | write | IG, FB | Put in a message as if a person sent it, for tests |
| publishing | `publish_media` | write | IG, FB | Publish an image, video, reel, story or carousel |
| publishing | `list_publications` | read | IG, FB | The plugin's publish jobs, by state |
| publishing | `list_media` | read | IG, FB | Published media, with permalinks |
| publishing | `get_media` | read | IG, FB | One media, its children and its counts |
| publishing | `list_stories` | read | IG, FB | The stories live now |
| publishing | `set_comments_enabled` | write | IG, FB | Turn comments on or off for one media |
| publishing | `delete_media` | destructive | FB | Delete one post, reel, story or carousel |
| engagement | `list_comments` | read | IG, FB | Comments of one media, with replies |
| engagement | `reply_to_comment` | write | IG, FB | Answer a comment in public |
| engagement | `create_comment` | write | IG, FB | Comment on the account's own media |
| engagement | `hide_comment` | write | IG, FB | Hide or unhide a comment |
| engagement | `delete_comment` | destructive | IG, FB | Delete a comment |
| engagement | `list_mentions` | read | IG, FB | Media the account is tagged or mentioned in |
| engagement | `reply_to_mention` | write | IG, FB | Answer a caption or comment that mentions the account |
| engagement | `like` | write | FB | Like or unlike a media or a comment |
| engagement | `search_hashtag` | read | FB, reviewed | Top or recent media of one hashtag |
| engagement | `discover_business` | read | FB, reviewed | Another business account's public profile and media |
| insights | `get_account_insights` | read | IG, FB | Account metrics and demographics, by period |
| insights | `get_media_insights` | read | IG, FB | One media's metrics |

- The illustrative names in the request, such as `instagram.media.publish`, become `instagram_publish_media`, because the host names a tool `<adapter>_<action>`.
- Nothing follows or unfollows, lists followers, searches people or edits a caption, because the API has no such call.
- A post at a later time is not an input of `publish_media`. It is a scheduled call of it.

### Events

The plugin registers the trigger type `instagram`. Its form has a connector field marked `x-ahpd-connector: instagram`, so an automation names the account it watches.

| Event | When |
| --- | --- |
| `comment` | A comment or a reply on the account's media |
| `mention` | A caption or comment mentions the account |
| `story_mention` | A story mentions the account |
| `story_reply` | A person answered a story |
| `live_comment` | A comment on a live broadcast |
| `publication_published` | A publication went live, with its permalink |
| `publication_failed` | A publication failed, with the reason |
| `token_expiring` | The token has fewer than 7 days |

- A new message fires the `messaging` trigger's `message` event, which already exists. The plugin does not fire a second one.
- `data` carries ids, the username, the text and the permalink. It never carries a token.

### The workflows the request names

| Workflow | How it runs |
| --- | --- |
| A bot answers customers | The connector's `responder` is `bot://<slug>`. Messaging wakes the bot, the bot answers through `post_message`, and the window and quick replies come from the driver |
| An agent moderates comments | An automation on `instagram` / `comment` starts a session bound to the connector. The agent reads the comment and calls `hide_comment` or `reply_to_comment`. A rule makes `delete_comment` ask |
| A weekly engagement report | A schedule automation starts a session that calls `get_account_insights` and `get_media_insights` and writes the report |
| A publication waits for a person | The agent calls `publish_media`. The host asks the person, push tells them, and the question shows the caption and the media. Allow publishes it |
| A scheduled post | A scheduled tool call of `publish_media`, at one time or on a cron schedule |
| Feedback across comments and messages | A session calls `list_comments`, `list_conversations` and `read_conversation`, or reads the messaging inbox, and summarises |

### Changes to ahpd

Each change is its own plan. The plugin's phase 1 needs the first three.

| Change | What it adds | Needed by | Who else gains |
| --- | --- | --- | --- |
| **An audit store** | The `audit` port, monthly JSONL files by default, one record per action call on every path, and `ActionCall` carrying the caller. See [its brief](the-host-keeps-an-audit-of-what-was-done.md) | The audit of every call, and a publish job's caller (phase 1) | Every adapter |
| **Helpers in the SDK for messaging plugins** | The four parts in *The SDK helpers* | Both WhatsApp fixes and the Instagram plugin (phase 1) | `@ahpd/webhook`, `@ahpd/messaging`, Telegram |
| **Messaging without templates** | The window error says what the platform allows, not "use a template", when `window.template` is `false`. `quickReplies` draws a `choices` message. An echo the plugin passes is an outbound message and a takeover | The messaging driver (phase 1) | Telegram, Messenger |
| **Action effects** | A `Capability` says `effect: 'read' \| 'write' \| 'destructive'`. The action tool sets `readOnlyHint` and `destructiveHint`, and a `destructive` tool asks by default | Default approval for deletes (phase 2) | WhatsApp, Activepieces |
| **Asking on every path** | A connector action called through `toolsFor` or `/mcp` meets the same ask-every-time rule as a session's call | A flow that calls an Instagram tool (phase 2). It is a defect today for WhatsApp too | Every adapter |
| **Per-connector actions** | `Adapter.actions?(connector)` answers the actions one connector can run. The host offers a tool only for those, and narrows the alias enum | Hiding `delete_media` on Instagram Login (phase 2) | Activepieces, WhatsApp |
| **A redirect sign-in** | `signIn.flow: 'redirect'`: the host serves the callback, checks `state`, and hands the code to the adapter's `exchange` | Sign-in without a pasted token (phase 2) | The deferred Activepieces OAuth2 |
| **A scheduled tool call** | An automation whose target is one tool with a fixed input, at one time or on a cron schedule, run as the automation's owner with no session. The same permission rules apply when it runs. A host tool lets an agent schedule a call, and that call asks first. When the call asks at run time, the call's `wait` says how long the owner has to answer: `0` fails at once, the default is 30 minutes, and the most is 24 hours. The owner is notified, and a call with no answer fails and says so on the run | Scheduled posts (phase 2) | Every tool and adapter |
| **Rules per account** | A permission rule may name a connector as well as a tool, so a person can allow company A's account and ask for company B's | Later, not phase 1 or 2. Softov, 2026-12-26: "yes latter. since account already have some controls over connectors" | Every adapter |

- None of these puts an Instagram word in the SDK or the server.

### The SDK helpers

Each helper has no vendor in it and already has two or more users.
The Meta parts stay in each plugin, copied: the `hub.challenge` handshake, the `X-Hub-Signature-256` header, the Graph errors and the usage header.

| Helper | What it does | Who has a copy today | Who uses it |
| --- | --- | --- | --- |
| A path inside a folder | Resolves a path only inside `call.files`, and refuses one that leaves it | A private `within` in [`code://packages/sdk/src/plugins/pluginparts.ts#L111`](../../packages/sdk/src/plugins/pluginparts.ts#L111) | The WhatsApp fix, Instagram |
| A timing-safe HMAC check | Checks a signature of a body with a secret, in hex or base64 | [`code://packages/webhook/src/auth.ts#L51-L54`](../../packages/webhook/src/auth.ts#L51-L54), [`code://packages/whatsapp/src/webhook.ts#L5-L24`](../../packages/whatsapp/src/webhook.ts#L5-L24), [`code://packages/sdk/src/access/relay.ts#L153`](../../packages/sdk/src/access/relay.ts#L153) | The WhatsApp fix, Instagram, `@ahpd/webhook` |
| Seen ids with an expiry | Says whether an id was seen, over `host.records`, and drops ids older than a set time | `markSeen` in [`code://packages/messaging/src/store.ts#L155-L161`](../../packages/messaging/src/store.ts#L155-L161), which never drops an id | Instagram comments and events, `@ahpd/messaging` |
| A limiter per key | Counts calls per key over a window of any length: 5 seconds, a second, an hour | The minute meter in [`code://packages/sdk/src/usage/minute.ts`](../../packages/sdk/src/usage/minute.ts), for one window length | Instagram, WhatsApp later |

- The served media URL stays in the Instagram plugin, because no other plugin needs it yet.
- The retry of a failed `GET` stays in each plugin's Graph client.
- `markSeen` keeping every id forever is a side finding. Moving messaging to the helper fixes it, in its own change.
- The Meta parts are copied from `@ahpd/whatsapp`, and no `@ahpd/meta` package is made for now.
  Softov, 2026-12-26: "we can copy the code", "vendor specific stay. even if duplicated, not new dependency /meta for now".

### The WhatsApp fixes

The Instagram plan fixes two WhatsApp problems, with the same helpers. Softov, 2026-12-26: "to be fix within this instagram implementation".

- [A WhatsApp action reads or writes any local path the model names](../problems/a-whatsapp-action-reads-and-writes-any-local-path.md).
- A WhatsApp webhook delivery passed when any connector's app secret signed it. [Task 01 of the Instagram plan](../plans/plugin/20261226-0913-an-instagram-account-is-a-connector/task-01-whatsapp-checks-each-connector.md) fixed it.

### Phases

| Phase | What ships | Why first |
| --- | --- | --- |
| 1 | Instagram Login and Facebook Login, with a pasted app id, secret and token, and the refresh. Webhook with per-account signature and dedupe. Messaging driver and the messaging tools. Comments: list, reply, hide, delete, private reply, and the `comment` and `mention` events. Media and story lists. Account and media insights. Audit records. `simulate`. The two WhatsApp fixes | The most used and most reliable parts, on both setups, with no review |
| 2 | Publishing and the publish job. The served media URL. A scheduled tool call. Action effects, asking on every path, per-connector actions. Redirect sign-in | Publishing needs the media route, and scheduling needs the ahpd change |
| 3 | Facebook Login extras: delete media, likes, hashtag search, business discovery, resumable video upload. Ice breakers and the persistent menu. Human Agent tag. Live comments. Converting an image to JPEG before a post | Each needs a Page permission, a review, or both. The converter adds an image library |
| Later | Unified Login. Product tags and partnership posts. Threads as its own plugin | Meta's newest setup and the shop features need a business portfolio and review |

### Limitations and maintenance risks

- Only professional accounts work. A personal account cannot be connected.
- The plugin can answer only a person who wrote in the last 24 hours. A bot cannot start a conversation.
- History reaches only Meta's 20 latest messages of a thread. Older messages are only what ahpd stored.
- No following, follower lists or people search, ever, on the official API.
- A comment webhook needs a public account and a Live app.
- Meta moves features between setups. Delete and likes came only to Facebook Login, and new features come only to Unified Login. The `login` field keeps the door open.
- A Graph API version lives about two years. The default version moves with each plugin release, and a connector can pin one.
- Meta's pages contradict themselves on the daily post limit and the carousel size, so the plugin reads the limit and tests the size.
- An Instagram Login token lost after 60 days without a refresh means a person signs in again. A daemon that is down for weeks loses it.
- A self-hosted operator still makes their own Meta app, sets the callback URL, and may need Business Verification.

### Testing

- **Unit tests** in `packages/instagram/test`, with an injected `fetch`, as WhatsApp's tests do:
  - The webhook: the handshake, a good signature, a bad one, a delivery signed by another connector's secret, a duplicate delivery, a batch for two accounts.
  - The parser: each field in *The webhook*, from Meta's documented examples, kept as fixtures.
  - The client: each error code mapped to its code, the retry of a `GET`, no retry of a `POST`, the usage header slowing calls.
  - The publish job: each state change, a container that never finishes, a crash between the container and `media_publish`, a restart with a job still `publishing`.
  - The token refresh: the age window, the write-back, a failed refresh raising the alert.
  - The media route: a valid token, an expired one, a path outside `call.files`.
- **Contract tests** against `@ahpd/messaging`: the driver in `simulate` mode, a flow's quick replies, the window error, an echo as a takeover.
- **Host tests** in the SDK for each change in *Changes to ahpd*, beside the existing action-tool tests.
- **WhatsApp tests** for both fixes: a path outside `call.files` refused, and a body signed by another connector's secret refused for this connector.
- **Live checks**, by hand, with Softov's Business-type Meta app and professional account, listed in the plugin's README:
  a message in and out, a comment hidden, a reel published and a token refreshed.
  The last check, at the end of the work, is whether a Live app with Standard Access needs Business Verification.
- **A recorded fixture set** from the live check, with ids and names replaced, so the parser tests follow what Meta really sends.

## Out of scope

- A message that says the replies are automated. Softov, 2026-12-26: "this is not related with this development step".

## Open points

1. **Business Verification** for an own-account Live app is not settled by Meta's pages. It is checked at the end, as the last live check.
   Softov, 2026-12-26: "this can be done ad the end".
