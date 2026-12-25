---
title: How to start a session from an email
created: 2026-12-25
refs:
  - "[code://docs/plugins/WEBHOOKS.md](../../docs/plugins/WEBHOOKS.md) - the graph and bearer schemes, and the bot thread"
  - https://learn.microsoft.com/en-us/graph/change-notifications-delivery-webhooks - Microsoft Graph change notifications to a webhook
  - https://developers.google.com/apps-script/reference/gmail - Gmail in Apps Script
  - https://developers.cloudflare.com/email-routing/email-workers/ - Cloudflare Email Workers
---

# A session from an email

An email arrives, and an agent reads it and acts: it answers, files a task, or fixes what the mail reports.
ahpd has no mail plugin, so a mail service calls the webhook plugin.

| Mailbox | Bridge | New session | Continue the session |
| --- | --- | --- | --- |
| Gmail or Google Workspace | An Apps Script that runs every minute | One chat per mail thread, with a bot | Yes. A reply in the same mail thread adds a turn |
| Outlook or Microsoft 365 | A Microsoft Graph subscription | One run per notification | No |
| Any address on your own domain | A Cloudflare Email Worker | One chat per sender, or one run per mail | Yes, with a bot |

## Gmail: an Apps Script posts each new mail

The script finds unread mail with the label `agent`, sends it, and marks it read.
A Gmail filter puts the label on the mail the agent must see.

### 1. The bot connector

```bash
openssl rand -hex 32 | tee /dev/stderr | ahpd vault set host:connector/mail-bot/secret
```

`~/.config/ahpd/connectors/mail-bot.json`:

```json
{
  "id": "mail-bot",
  "adapter": "webhook",
  "owner": "host",
  "title": "Mail",
  "config": {
    "bot": "bot://inbox",
    "auth": "bearer",
    "secret": { "$secret": "host:connector/mail-bot/secret" }
  }
}
```

### 2. The script

At https://script.google.com, make a project with this code.
Save the secret in Project settings, Script properties, as `AHPD_TOKEN`.

```js
const URL = 'https://hooks.example.com/plugins/webhook/mail-bot';

function sendNewMail() {
  const token = PropertiesService.getScriptProperties().getProperty('AHPD_TOKEN');
  const threads = GmailApp.search('label:agent is:unread', 0, 20);
  for (const thread of threads) {
    for (const message of thread.getMessages().filter((m) => m.isUnread())) {
      const text = [
        `From: ${message.getFrom()}`,
        `Subject: ${message.getSubject()}`,
        `Date: ${message.getDate().toISOString()}`,
        '',
        message.getPlainBody().slice(0, 20000),
      ].join('\n');
      const answer = UrlFetchApp.fetch(URL, {
        method: 'post',
        contentType: 'application/json',
        headers: { Authorization: `Bearer ${token}` },
        payload: JSON.stringify({ thread: `gmail-${thread.getId()}`, text }),
        muteHttpExceptions: true,
      });
      if (answer.getResponseCode() < 300) message.markRead();
    }
  }
}
```

In Triggers, add a time-driven trigger for `sendNewMail`, every minute.
The thread is the Gmail thread id, so a reply in the same mail thread reaches the same chat.

## Outlook or Microsoft 365: a Graph subscription

Graph posts a notification when a mail arrives in a folder.
ahpd answers Graph's `validationToken` check and compares the `clientState` with the secret.

`~/.config/ahpd/connectors/outlook.json`:

```json
{
  "id": "outlook",
  "adapter": "webhook",
  "owner": "host",
  "config": {
    "automation": "outlook-new-mail",
    "auth": "graph",
    "secret": { "$secret": "host:connector/outlook/secret" }
  }
}
```

The subscription, made with a Graph token that may read the mailbox:

```bash
curl -X POST https://graph.microsoft.com/v1.0/subscriptions \
  -H "Authorization: Bearer $GRAPH_TOKEN" -H 'content-type: application/json' \
  -d '{
    "changeType": "created",
    "notificationUrl": "https://hooks.example.com/plugins/webhook/outlook",
    "resource": "me/mailFolders('\''Inbox'\'')/messages",
    "expirationDateTime": "2026-12-28T00:00:00Z",
    "clientState": "<the same secret>"
  }'
```

`~/.config/ahpd/automations/outlook-new-mail.md`:

```markdown
---
title: Read a new Outlook mail
enabled: true
session:
  provider: claude
_meta:
  ahpd:
    overlap: queue
triggers: []
---

New mail arrived in Outlook. The Graph notification is this JSON:

{{event.body}}

For each item in `value`, read the message at `resource` with the Microsoft 365 tool, and decide what it needs.
```

The notification names the message and holds none of its text, so the session needs a Microsoft 365 tool to read it.
A mail subscription lasts at most about three days.
A schedule automation that renews it each day is [session-on-weekdays-at-0830.md](session-on-weekdays-at-0830.md) with another prompt.

## Any address: a Cloudflare Email Worker

Cloudflare Email Routing hands each mail to your address to a Worker, and the Worker posts it.

```js
import PostalMime from 'postal-mime';

export default {
  async email(message, env) {
    const mail = await PostalMime.parse(message.raw);
    await fetch('https://hooks.example.com/plugins/webhook/mail-bot', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.AHPD_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        thread: `mail-${message.from}`,
        text: `From: ${message.from}\nSubject: ${mail.subject}\n\n${mail.text ?? ''}`,
      }),
    });
  },
};
```

## Answer the mail

The agent answers with a mail tool: a Gmail or Microsoft 365 MCP server, or the Activepieces Resend or SMTP piece.
[tutorials-needed.md](tutorials-needed.md) lists the MCP servers.

## What is missing

- No mail trigger in ahpd.
  It would be a plugin that reads a mailbox by IMAP, Gmail or Graph, and maps each mail thread to a session.
- No Gmail piece: the Activepieces plugin does not do OAuth2 or triggers yet.
- Gmail's own push goes through Google Pub/Sub, whose push call carries a Google token ahpd does not check.
  The `query` scheme works with it, but the call holds only a history id.
