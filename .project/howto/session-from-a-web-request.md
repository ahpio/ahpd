---
title: How to start or continue a session from a web request in any tool
created: 2026-12-25
refs:
  - "[code://docs/plugins/WEBHOOKS.md](../../docs/plugins/WEBHOOKS.md) - the bearer scheme, the bot thread and the reply modes"
  - "[code://docs/server/MCP.md](../../docs/server/MCP.md) - the /mcp door"
  - "[code://packages/sdk/src/tools/session.ts#L690-L706](../../packages/sdk/src/tools/session.ts#L690-L706) - the create_session input"
  - "[code://packages/sdk/src/tools/server.ts#L785-L790](../../packages/sdk/src/tools/server.ts#L785-L790) - /mcp answers initialize, tools/list and tools/call"
---

# A session from a web request

Any program that sends HTTP can start a session.
Examples are a CI job, a cron job, a form, a backend, or a button in an internal tool.
There are three doors, and each fits another need.

| Door | Token | New session | Continue | Gets the answer back |
| --- | --- | --- | --- | --- |
| A webhook to an automation | The endpoint's own secret | One run per call | With `target: previousSession` | No |
| A webhook to a bot | The endpoint's own secret | One chat per `thread` | Yes, same `thread` | Yes: `sync` or `callback` |
| The `/mcp` door | A person's ahpd token | `create_session` | `send_message` | Read with `get_session_context` |

A webhook secret opens one endpoint only, so it is the safer token to put in another system.
A person's token acts as that person on every session tool their grants allow.

## Door 1: start an automation

The connector, with the bearer scheme, the default:

```json
{
  "id": "deploys",
  "adapter": "webhook",
  "owner": "host",
  "config": { "automation": "check-deploy", "secret": { "$secret": "host:connector/deploys/secret" } }
}
```

The automation reads the body as `{{event.body}}`:

```markdown
---
title: Check a deploy
enabled: true
session:
  provider: claude
triggers: []
---

A deploy finished: {{event.body}}. Check that the service answers, and read the error log of the last ten minutes.
```

The call:

```js
await fetch('https://hooks.example.com/plugins/webhook/deploys', {
  method: 'POST',
  headers: { Authorization: `Bearer ${process.env.AHPD_HOOK_TOKEN}`, 'content-type': 'application/json' },
  body: JSON.stringify({ service: 'api', version: '1.42.0', env: 'production' }),
});
// 202 { "connector": "deploys", "automation": "check-deploy" }
```

## Door 2: talk to a bot, one conversation per thread

The connector:

```json
{
  "id": "app",
  "adapter": "webhook",
  "owner": "host",
  "config": {
    "bot": "bot://helper",
    "secret": { "$secret": "host:connector/app/secret" },
    "reply": "sync",
    "syncTimeoutSeconds": 60
  }
}
```

The call, from Node 22 or a browser backend:

```js
async function ask(thread, text) {
  const answer = await fetch('https://hooks.example.com/plugins/webhook/app', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.AHPD_HOOK_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ thread, text }),
  });
  return answer.json(); // { thread, queuedMessageId, turn, status, text, error }
}

await ask('order-1042', 'The customer says the parcel did not arrive. What do we know?');
await ask('order-1042', 'They sent a photo of the label. Open a claim with the carrier.');
```

The second call goes to the same chat, so the bot sees the first.

| `reply` | The call answers |
| --- | --- |
| `none` | 202 at once. The default |
| `sync` | 200 with the turn's text when it ends, or 202 `running` after the timeout |
| `callback` | 202 at once, then a signed POST to the `callback` URL in the body when the turn ends. Needs `callbackPrefix` |

A bot chat runs no model itself, so `text` is empty until the bot posts into its chat: [WEBHOOKS.md](../../docs/plugins/WEBHOOKS.md#the-reply).

## Door 3: the `/mcp` door, full control

Turn it on in the daemon config:

```json
{ "httpApi": true, "mcpTools": "all" }
```

Mint a token for the person the sessions belong to:

```bash
ahpd token mint
```

Each call is one JSON-RPC `tools/call` to `/mcp`:

```js
const AHPD = 'https://ahpd.example.com/mcp';

async function tool(name, args) {
  const answer = await fetch(AHPD, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.AHPD_TOKEN}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method: 'tools/call', params: { name, arguments: args } }),
  });
  const { result, error } = await answer.json();
  if (error) throw new Error(error.message);
  return result.content.map((part) => part.text).join('\n');
}

// Start a session.
const started = await tool('create_session', {
  relationship: 'independent',
  title: 'Nightly import failed',
  workspace: '/work/importer',
  prompt: 'The nightly import failed with "duplicate key". Find the row and fix the importer.',
});

// Find it again later, and continue it.
const rows = await tool('list_sessions', { title: 'Nightly import failed', limit: 1 });
await tool('send_message', { session: '<the session URI from rows>', message: 'It failed again tonight. Same cause?' });
```

The tool answers are text written for a model, so read the session URI out of the answer before you rely on it.

## A small library for users

The calls are short, but every user writes the same `fetch`, retry and signature code.
An `@ahpd/dispatch` package would hold it, with one function per door:

```js
import { dispatch } from '@ahpd/dispatch';

const ahpd = dispatch({ url: 'https://hooks.example.com', token: process.env.AHPD_HOOK_TOKEN });

await ahpd.event('deploys', { service: 'api', version: '1.42.0' });        // door 1
const reply = await ahpd.ask('app', { thread: 'order-1042', text: '...' }); // door 2
```

What the package would do:

- Retry a 5xx and a network failure with a backoff.
  Never retry a 504 on a bot call, because the plugin says not to repeat it.
- Sign the body with Standard Webhooks headers, so the endpoint can use `auth: standard` and refuse a replayed call.
- Check the signature of a `callback` POST, for the caller's own server.
- Ship as ESM with no dependency, for Node, Deno, Bun, Workers and the browser.

This package does not exist yet.

## What is missing

- `@ahpd/dispatch`, from *A small library for users*.
- An `/api` route that starts a session from a JSON body, without the MCP framing.
- A way to name a session by an outside key in the `/mcp` door, as a bot endpoint names a chat by `thread`.
