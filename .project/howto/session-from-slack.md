---
title: How to start a session from a Slack message or reaction
created: 2026-12-25
refs:
  - "[code://docs/plugins/WEBHOOKS.md](../../docs/plugins/WEBHOOKS.md) - the slack scheme and its url_verification handshake"
  - https://api.slack.com/apis/events-api - the Events API
  - https://api.slack.com/events/reaction_added - the reaction_added event
---

# A session from a Slack message or reaction

A person mentions the app in a channel, or adds a reaction such as `:robot_face:` to a message, and an agent works on it.
ahpd checks Slack's signature and answers Slack's URL check itself.

| Starts on | Slack event | `match` |
| --- | --- | --- |
| A mention of the app | `app_mention` | `"body.event.type": "app_mention"` |
| A direct message to the app | `message`, channel type `im` | `"body.event.type": "message"`, `"body.event.channel_type": "im"` |
| A reaction | `reaction_added` | `"body.event.type": "reaction_added"`, `"body.event.reaction": "robot_face"` |

## 1. The Slack app

1. Make an app at https://api.slack.com/apps.
2. Copy the Signing Secret from Basic Information.
3. In OAuth and Permissions, add the bot scopes `app_mentions:read`, `reactions:read`, `channels:history` and `chat:write`, and install the app.
4. In Event Subscriptions, turn events on and set the Request URL to `https://hooks.example.com/plugins/webhook/slack`.
   Slack sends a `url_verification` call, and ahpd answers its challenge once the connector exists.
5. Subscribe to the bot events `app_mention` and `reaction_added`.

## 2. The connector

```bash
printf '%s' '<the Signing Secret>' | ahpd vault set host:connector/slack/secret
```

`~/.config/ahpd/connectors/slack.json`:

```json
{
  "id": "slack",
  "adapter": "webhook",
  "owner": "host",
  "title": "Slack",
  "config": {
    "automation": "slack-ask",
    "auth": "slack",
    "secret": { "$secret": "host:connector/slack/secret" },
    "match": {
      "body.type": "event_callback",
      "body.event.type": ["app_mention", "reaction_added"]
    }
  }
}
```

One connector takes both events here, and the prompt tells them apart.
For a reaction with one emoji only, use two connectors, because `match` ties every path together.

## 3. The automation

`~/.config/ahpd/automations/slack-ask.md`:

```markdown
---
title: Answer in Slack
enabled: true
session:
  provider: claude
  workingDirectories:
    - file:///work/api
_meta:
  ahpd:
    overlap: parallel
triggers: []
---

A Slack event arrived. The payload is this JSON:

{{event.body}}

The request headers are {{event.headers}}. If they hold `x-slack-retry-num`, this is a repeat: stop and do nothing.
If `event.type` is `app_mention`, the request is `event.text`, in channel `event.channel`, thread `event.thread_ts` or `event.ts`.
If `event.type` is `reaction_added` with the reaction `robot_face`, read the message at `event.item.channel` and `event.item.ts`, and treat it as the request.
Do the work, then post the answer in that thread with the Slack tool.
```

## Continue the same conversation

A Slack thread is not mapped to a session by itself.
Two ways get close:

- `target: { kind: previousSession }` on the automation keeps one session for the whole channel, which fits a small team channel.
- A bot endpoint keeps one chat per `thread`, but Slack does not send `thread` and `text`.
  A small relay, such as a Cloudflare Worker, reads the Slack event and posts `{ "thread": "<channel>-<thread_ts>", "text": "<event.text>" }` to a bearer bot connector.
  The relay then checks the Slack signature itself.

## Answer in Slack

The session needs a Slack tool to post its answer:

- A Slack MCP server, listed in [tutorials-needed.md](tutorials-needed.md), with the app's bot token.
- `curl` to `chat.postMessage` with the bot token from the vault, run through `ahpd vault exec`.

The Activepieces Slack piece signs in with OAuth2, which the Activepieces plugin does not do yet.

## What is missing

- Slack sends a call again with `X-Slack-Retry-Num` when it gets no 2xx within 3 seconds.
  The plugin drops a repeat only for the `github` and `standard` schemes, so a Slack retry starts a second run.
  An automation target answers 202 at once, so a retry is rare.
  `match` cannot ask for a header to be absent, so `{{event.headers}}` goes in the prompt with "stop when `x-slack-retry-num` is set".
- No Slack platform in `@ahpd/messaging`, which today bridges WhatsApp.
  With it, a Slack thread would be a conversation that a bot or a flow answers, as WhatsApp is.
