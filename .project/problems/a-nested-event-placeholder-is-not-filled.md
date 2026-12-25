---
title: A nested event placeholder is not filled
status: open
date: 2026-12-25
severity: minor
refs:
  - "[code://packages/sdk/src/automations/wakemessage.ts#L42](../../packages/sdk/src/automations/wakemessage.ts#L42) - the placeholder pattern takes one dot"
  - "[code://packages/sdk/src/automations/wakemessage.ts#L45-L50](../../packages/sdk/src/automations/wakemessage.ts#L45-L50) - fieldText reads one top-level field of the data"
  - "[code://docs/plugins/WEBHOOKS.md](../../docs/plugins/WEBHOOKS.md) - shows {{event.body.repository.full_name}} as a working placeholder"
  - "[code://docs/sdk/AUTOMATIONS.md](../../docs/sdk/AUTOMATIONS.md) - says {{event.<field>}} is one top-level field"
---

## Symptom

A webhook automation with `{{event.body.issue.title}}` in its message gets that text as written, not the title.
`{{event.body}}` is filled with the whole body as JSON.

```bash
node -e 'import("./packages/sdk/dist/automations/wakemessage.js").then((m) => console.log(m.wakeMessage("{{event.body.issue.title}} | {{event.body}}", { event: "call", count: 1, trigger: "t", at: "now", data: { body: { issue: { title: "Crash" } } } })))'
```

The output starts with `{{event.body.issue.title}} | {"issue":{"title":"Crash"}}`.

## Cause

The pattern `\{\{(\w+)(?:\.(\w+))?\}\}` matches one dot only, and `fieldText` looks up one key of the fire's data.
The webhook plugin fires its data nested, as `connector`, `method`, `body`, `headers` and `query`.
WEBHOOKS.md describes dotted paths, and AUTOMATIONS.md describes one field, so the two docs disagree.

## Impact

Every webhook automation puts the whole payload in its prompt.
A GitHub pull request payload is large, so the prompt costs more and the agent must find the fields itself.
A person who follows WEBHOOKS.md gets a literal placeholder and no error.
The how-to files in `.project/howto/` work around it.

## Workaround

Write `{{event.body}}` and tell the agent which keys to read.

## Fix

- Fill a dotted path into the data, such as `{{event.body.issue.title}}`, and keep a missing path empty, as a missing field is now.
  A header with a dash, such as `x-github-event`, needs the pattern to take `-` in a segment.
- Or keep one level, and correct WEBHOOKS.md to say so.
