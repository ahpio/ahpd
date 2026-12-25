---
title: How-to, start or continue a session from outside the host
created: 2026-12-25
refs:
  - "[code://docs/sdk/AUTOMATIONS.md](../../docs/sdk/AUTOMATIONS.md) - triggers, targets, overlap and the automation file"
  - "[code://docs/plugins/WEBHOOKS.md](../../docs/plugins/WEBHOOKS.md) - the webhook connector, its schemes, match and targets"
  - "[code://docs/server/MCP.md](../../docs/server/MCP.md) - the /mcp door with create_session and send_message"
  - "[code://docs/plugins/BOTS.md](../../docs/plugins/BOTS.md) - bots, and a bot chat per webhook thread"
---

# How-to

Each file in this folder answers one question: how does an event outside the host start a session, or continue one.
The files describe what ahpd does today, with the config files and JSON it reads.
They have no screenshots, because they are raw material for docs, tutorials and marketing.
Where ahpd cannot do a case yet, the file says what is missing and the closest way that works now.

## The cases

| File | Event | Works today |
| --- | --- | --- |
| [session-from-email.md](session-from-email.md) | An email arrives | With a bridge: Outlook through Graph, Gmail through a script or a forwarder |
| [session-from-calendar.md](session-from-calendar.md) | A calendar event changes or starts | With a bridge, or a one-time automation |
| [session-from-github-new-issue.md](session-from-github-new-issue.md) | A GitHub issue is opened | Yes |
| [session-from-github-new-pull-request.md](session-from-github-new-pull-request.md) | A GitHub pull request is opened or updated | Yes |
| [session-from-github-failed-check.md](session-from-github-failed-check.md) | A GitHub workflow or check fails | Yes |
| [session-from-jira.md](session-from-jira.md) | A Jira issue is created or assigned | Yes |
| [session-from-slack.md](session-from-slack.md) | A Slack message or reaction | Yes, to start. A reply in Slack needs a Slack tool |
| [session-from-a-web-request.md](session-from-a-web-request.md) | Any program calls a URL | Yes, with a JavaScript example |
| [session-on-weekdays-at-0830.md](session-on-weekdays-at-0830.md) | Monday to Friday at 08:30 | Yes |
| [session-on-sunday-at-2300.md](session-on-sunday-at-2300.md) | Sunday at 23:00 | Yes |
| [tutorials-needed.md](tutorials-needed.md) | The tutorials still to write, and the MCP servers they use | Not a case |

## The three doors

Every case goes through one of three doors.

| Door | What it is | Starts | Continues |
| --- | --- | --- | --- |
| An automation | A Markdown file in `~/.config/ahpd/automations/<id>.md`. A `schedule` or an `event` trigger wakes it | A new session per run | `target.kind: previousSession` adds each run to the last run's session. `target.kind: chat` sends it to one chat |
| A webhook connector | A `webhook` connector of `@ahpd/webhook`, at `POST /plugins/webhook/<id>` | Starts the automation it names, or fires the `webhook` trigger | `config.bot` sends each call to a bot, one chat per `thread` |
| The `/mcp` door | The host's session tools over HTTP, with a person's token | `create_session` | `send_message` to a session URI |

## New session or existing one

| You want | Use |
| --- | --- |
| A fresh session for each event | An automation with no `target`, the default `newSession` |
| One running session that every event adds a turn to | An automation with `target: { kind: previousSession }` |
| One chat that a person chose | An automation with `target: { kind: chat, chat: <chat URI> }` |
| One conversation per outside thread, such as a pull request number | A webhook connector with `config.bot`, and the caller sends `thread` |
| Full control from your own code | The `/mcp` door: `create_session`, then `send_message` with the URI it answered |

`_meta.ahpd.overlap` says what an event does while the last run still works: `queue`, the default, `steer`, `parallel` or `skip`.
An automation runs at most 20 times an hour from events, so a busy source needs a `match` that keeps out the noise.

## The pieces every case shares

### Install the webhook plugin

```bash
ahpd plugin install @ahpd/webhook
ahpd restart
```

On a host with a users directory, the plugin needs its grants: `session:create`, `session:write`, `session:state`, `chat:create`, `chat:turns`, `chat:send`.

### Make a webhook connector

ahpd has no `ahpd connector` command yet.
A connector is made in one of two ways:

1. From a client, such as the ahpw Connectors page, which sends `x-ahpd/connectors/put` with the record as its params.
   The host moves `secret` into the vault.
2. By hand, as `~/.config/ahpd/connectors/<id>.json`, with the secret put in the vault first:

```bash
openssl rand -hex 32 | tee /dev/stderr | ahpd vault set host:connector/ci/secret
```

```json
{
  "id": "ci",
  "adapter": "webhook",
  "owner": "host",
  "config": {
    "automation": "ci-review",
    "auth": "bearer",
    "secret": { "$secret": "host:connector/ci/secret" }
  }
}
```

The endpoint is then `POST http://127.0.0.1:9187/plugins/webhook/ci`.

### Make the URL public

GitHub, Slack, Jira and the others call from the internet.

- `routes` in the daemon config puts every plugin route on its own listener, while AHP and `/api` stay on loopback.
- `@ahpd/tunnel-devtunnel` publishes the daemon with no open port.
- A Cloudflare tunnel is a brief: [a-cloudflare-tunnel-publishes-the-daemon.md](../briefs/a-cloudflare-tunnel-publishes-the-daemon.md).

```json
{
  "host": "127.0.0.1",
  "routes": { "port": 8443, "host": "0.0.0.0" },
  "origins": ["https://hooks.example.com"]
}
```

### Filter the calls with match

`config.match` maps a dotted path of the call to a string or a list of strings.
The call's value is compared as text, so a boolean is written `"false"` and a number `"42"`.
A path the call does not have blocks the call.

### Read the event in the prompt

An automation woken by a webhook fills `{{event.<field>}}` with one top-level field of the call: `{{event.body}}`, `{{event.headers}}`, `{{event.query}}` or `{{event.connector}}`.
A field that is an object arrives as JSON, so the prompt tells the agent which keys to read.
A deeper path, such as `{{event.body.issue.title}}`, is left in the message as written.
The placeholder pattern takes one dot only: [`code://packages/sdk/src/automations/wakemessage.ts#L42`](../../packages/sdk/src/automations/wakemessage.ts#L42).
[WEBHOOKS.md](../../docs/plugins/WEBHOOKS.md) shows deeper paths, so the doc and the code disagree: [a-nested-event-placeholder-is-not-filled.md](../problems/a-nested-event-placeholder-is-not-filled.md).
The host adds a summary of the event at the end of the message: what woke the run, the count and the time.

## What every case is missing

These gaps repeat across the files, so they are listed once.

- No connector command in the CLI, so a hand-made connector needs a vault name and a JSON file.
- No deep placeholder: `{{event.body}}` puts the whole payload in the prompt, which is large for a GitHub pull request.
- No trigger from an Activepieces piece: the plugin offers actions only, and its README says triggers and OAuth2 wait for a later plan.
- No source keeps a map from an outside thread, such as an issue number, to a session, except a bot webhook with `thread`.
  [initiators-start-sessions.md](../ideas/initiators-start-sessions.md) and [github-gitlab-and-redmine-are-plugins.md](../ideas/github-gitlab-and-redmine-are-plugins.md) hold that work.
- No answer goes back to the source by itself.
  The agent posts back with a tool: an MCP server, an Activepieces action, or `gh` in its shell.
