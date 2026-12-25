---
title: How to start a session from a Jira issue or assignment
created: 2026-12-25
refs:
  - "[code://docs/plugins/WEBHOOKS.md](../../docs/plugins/WEBHOOKS.md) - the bearer and hmac schemes, match, and the bot thread"
  - https://support.atlassian.com/cloud-automation/docs/jira-automation-actions/#Send-web-request - Jira Automation's Send web request action
  - https://developer.atlassian.com/cloud/jira/platform/webhooks/ - Jira Cloud webhooks
---

# A session from a Jira issue or assignment

An issue is created in a project, or assigned to the agent's account, and an agent starts work on it.
Two ways work today.

| Way | Proof | New session | Continue the session |
| --- | --- | --- | --- |
| A Jira Automation rule with Send web request | A bearer header the rule sends | One chat per issue key, with a bot | Yes. A comment on the same issue adds a turn |
| A Jira admin webhook | An HMAC signature over the body | One run per event, with an automation | No |

Way 1 is the easier one: a project admin makes the rule, and the rule writes the body ahpd wants.

## Way 1: Jira Automation talks to a bot

### 1. The connector

```bash
openssl rand -hex 32 | tee /dev/stderr | ahpd vault set host:connector/jira-bot/secret
```

`~/.config/ahpd/connectors/jira-bot.json`:

```json
{
  "id": "jira-bot",
  "adapter": "webhook",
  "owner": "host",
  "title": "Jira",
  "config": {
    "bot": "bot://jira-dev",
    "auth": "bearer",
    "secret": { "$secret": "host:connector/jira-bot/secret" },
    "reply": "none"
  }
}
```

### 2. The rule

In the Jira project, open Project settings, then Automation, then Create rule.

| Part | Value |
| --- | --- |
| Trigger | Issue assigned. Add the condition Assignee is the agent's account. Or Issue created |
| Action | Send web request |
| URL | `https://hooks.example.com/plugins/webhook/jira-bot` |
| HTTP method | POST |
| Web request body | Custom data |
| Headers | `Authorization` = `Bearer <the secret>`, marked hidden. `Content-Type` = `application/json` |

The custom data:

```json
{
  "thread": "{{issue.key}}",
  "text": "Jira issue {{issue.key}} is yours: {{issue.summary}}\n\n{{issue.description.jsonEncode}}\n\nLink: {{issue.url}}"
}
```

Add a second rule with the trigger Issue commented and the same action, with `{{comment.body.jsonEncode}}` as the text.
The thread is the issue key, so the comment reaches the same chat.

## Way 2: a Jira webhook starts an automation

A Jira Cloud admin makes the webhook in Settings, System, WebHooks, with a secret.
Jira then signs the body with HMAC-SHA256 and sends it as `X-Hub-Signature: sha256=<hex>`.
Check the header name against the Atlassian page in the refs before you publish this, because it was not tested here.

`~/.config/ahpd/connectors/jira.json`:

```json
{
  "id": "jira",
  "adapter": "webhook",
  "owner": "host",
  "config": {
    "automation": "jira-new-work",
    "auth": "hmac",
    "header": "x-hub-signature",
    "algorithm": "sha256",
    "encoding": "hex",
    "prefix": "sha256=",
    "secret": { "$secret": "host:connector/jira/secret" },
    "match": {
      "body.webhookEvent": ["jira:issue_created", "jira:issue_updated"],
      "body.issue.fields.assignee.accountId": "<the agent account's id>"
    }
  }
}
```

That `match` takes an issue created or changed while it is assigned to the agent's account.
It also takes every other edit of that issue.
So the prompt tells the agent to read `changelog`, and to stop when the assignee did not change.

`~/.config/ahpd/automations/jira-new-work.md`:

```markdown
---
title: Work on a Jira issue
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

A Jira event arrived. The payload is this JSON:

{{event.body}}

If `webhookEvent` is `jira:issue_updated` and `changelog.items` has no `assignee` change, stop and do nothing.
Otherwise read `issue.key`, `issue.fields.summary` and `issue.fields.description`, and start the work.
```

## Answer on Jira

The agent comments and moves the issue with a Jira tool:

- The Atlassian remote MCP server, listed in [tutorials-needed.md](tutorials-needed.md).
- The Activepieces Jira Cloud piece, as a connector bound to the session or the bot.

## What is missing

- No Jira trigger type: a plugin that keeps issue key to session, as [initiators-start-sessions.md](../ideas/initiators-start-sessions.md) says.
- `match` compares equal values only, so "the assignee changed to X" needs the prompt to check the changelog.
