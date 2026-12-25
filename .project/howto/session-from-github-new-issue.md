---
title: How to start a session from a new GitHub issue
created: 2026-12-25
refs:
  - "[code://docs/plugins/WEBHOOKS.md](../../docs/plugins/WEBHOOKS.md) - the github scheme, match and the automation target"
  - "[code://docs/sdk/AUTOMATIONS.md](../../docs/sdk/AUTOMATIONS.md) - the automation file and overlap"
  - https://docs.github.com/en/webhooks/webhook-events-and-payloads#issues - the issues event and its actions
---

# A session from a new GitHub issue

A person opens an issue, and an agent reads it, looks at the code and answers or opens a pull request.
Two ways work today: a GitHub webhook to an automation, or a GitHub Action that calls a bot.

| Way | New session | Continue the session |
| --- | --- | --- |
| A webhook to an automation | One per issue | No. Each event is a new run |
| A GitHub Action to a bot | One chat per issue | Yes. A comment on the same issue goes to the same chat |

## Way 1: a webhook starts an automation

### 1. The automation

`~/.config/ahpd/automations/github-new-issue.md`:

```markdown
---
title: Triage a new GitHub issue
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

A new GitHub issue was opened. The GitHub event payload is this JSON:

{{event.body}}

Read `issue.number`, `issue.title`, `issue.body` and `issue.user.login`.
Find the code the issue is about. If the fix is small and clear, make it on a branch and open a pull request that says "Fixes #<number>".
Otherwise, comment on the issue with what you found and a question, using `gh issue comment`.
```

`triggers: []` makes it manual only, and the connector starts it.
`overlap: parallel` gives each issue its own run, also when two arrive together.

### 2. The connector

Put the secret in the vault, and give GitHub the same value:

```bash
openssl rand -hex 32 | tee /dev/stderr | ahpd vault set host:connector/github-issues/secret
```

`~/.config/ahpd/connectors/github-issues.json`:

```json
{
  "id": "github-issues",
  "adapter": "webhook",
  "owner": "host",
  "title": "GitHub new issues",
  "config": {
    "automation": "github-new-issue",
    "auth": "github",
    "secret": { "$secret": "host:connector/github-issues/secret" },
    "match": {
      "headers.x-github-event": "issues",
      "body.action": "opened"
    }
  }
}
```

`match` keeps only `issues` events with the action `opened`.
Every other call answers 202 with `{ "skipped": true }`, so GitHub does not retry it.

### 3. GitHub

In the repository, open Settings, then Webhooks, then Add webhook:

| Field | Value |
| --- | --- |
| Payload URL | `https://hooks.example.com/plugins/webhook/github-issues` |
| Content type | `application/json` |
| Secret | The value from step 2 |
| Events | Let me select individual events: Issues |

GitHub sends a `ping` first. `match` skips it.

### Variants

- Only issues with a label: use `"body.action": "labeled"` and `"body.label.name": "agent"`.
- Only issues assigned to the bot account: use `"body.action": "assigned"` and `"body.assignee.login": "my-bot"`.
- A GitHub App at the organization sends the same events to the same connector.

## Way 2: a GitHub Action talks to a bot, one chat per issue

A bot endpoint takes `{ "thread", "text" }`, and each `thread` is its own chat with the bot.
GitHub does not send that shape, so a small workflow sends it.

### 1. The bot connector

`~/.config/ahpd/connectors/github-bot.json`:

```json
{
  "id": "github-bot",
  "adapter": "webhook",
  "owner": "host",
  "config": {
    "bot": "bot://triage",
    "auth": "bearer",
    "secret": { "$secret": "host:connector/github-bot/secret" }
  }
}
```

The bot `triage` is a bot record of `@ahpd/bot`, with its persona and its folder: [BOTS.md](../../docs/plugins/BOTS.md).

### 2. The workflow

`.github/workflows/ahpd.yml` in the repository, with the secret as `AHPD_HOOK_TOKEN`:

```yaml
name: ahpd
on:
  issues:
    types: [opened]
  issue_comment:
    types: [created]
jobs:
  send:
    if: github.event.comment.user.type != 'Bot'
    runs-on: ubuntu-latest
    steps:
      - name: Send the issue to the bot
        env:
          TOKEN: ${{ secrets.AHPD_HOOK_TOKEN }}
          NUMBER: ${{ github.event.issue.number }}
          TITLE: ${{ github.event.issue.title }}
          BODY: ${{ github.event.comment.body || github.event.issue.body }}
          REPO: ${{ github.repository }}
        run: |
          jq -n --arg thread "$REPO#$NUMBER" \
                --arg text "Issue $REPO#$NUMBER: $TITLE

          $BODY" '{thread: $thread, text: $text}' |
          curl -sf -X POST https://hooks.example.com/plugins/webhook/github-bot \
            -H "Authorization: Bearer $TOKEN" \
            -H 'content-type: application/json' --data @-
```

The first event of an issue opens a chat, and each later comment on the same issue is a new turn in that chat.

## What is missing

- A webhook to an automation has no map from issue to session, so it cannot continue.
  [github-gitlab-and-redmine-are-plugins.md](../ideas/github-gitlab-and-redmine-are-plugins.md) plans an issue initiator that keeps it.
- The run reads the whole payload as JSON, because a deeper placeholder is not filled: [README.md](README.md#read-the-event-in-the-prompt).
- The agent answers on GitHub with `gh` or the GitHub MCP server, so the session needs a GitHub token it may use.
