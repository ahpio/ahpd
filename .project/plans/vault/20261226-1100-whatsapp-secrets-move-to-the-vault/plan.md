---
title: WhatsApp connector secrets move to the vault
domain: vault
status: built
priority: high
created: 2026-12-26
revalidated: 2026-12-26
changes:
  - specs/vault.md
refs:
  - git://4e9a033f1 - the branch when planned
  - git://a5cae1bc9 - the last commit that holds problems/whatsapp-connector-secrets-are-plain-text.md
  - "[code://packages/whatsapp/src/adapter.ts#L780-L782](../../../../packages/whatsapp/src/adapter.ts#L780-L782) - the three fields, now marked `secret: true`"
  - "[code://packages/instagram/src/adapter.ts#L201-L204](../../../../packages/instagram/src/adapter.ts#L201-L204) - the pattern the WhatsApp schema copies"
  - "[code://packages/sdk/src/connectors/channel.ts#L237-L287](../../../../packages/sdk/src/connectors/channel.ts#L237-L287) - `PLAIN_SECRET`, `plainHeld` and `everyValueHeld`"
  - "[code://packages/sdk/src/connectors/channel.ts#L894-L955](../../../../packages/sdk/src/connectors/channel.ts#L894-L955) - `openOne`, `movePlain` and `raisePlain`"
  - "[code://packages/sdk/src/connectors/channel.ts#L2001-L2025](../../../../packages/sdk/src/connectors/channel.ts#L2001-L2025) - `keepSecrets`, which the move reuses for its names and its owner rule"
  - "[code://packages/sdk/src/channels/owners.ts#L31-L32](../../../../packages/sdk/src/channels/owners.ts#L31-L32) - `HELD`, the `<set>` marker a read answers"
---

## Goal

A WhatsApp connector keeps its access token, its app secret and its verify token in the vault, as an Instagram connector does.
A record written before the fix moves its values to the vault the next time the daemon opens it, with no action from a person.
No read of the connectors channel answers a plain value of a secret field, before or after the move.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `rg "secret: true|format: 'password'" packages/*/src` - only the WhatsApp adapter marks a credential `format: 'password'` without `secret`.
- `rg "keepSecrets" packages/sdk/src` - the secret command and the refresh write a value to the vault through it, under the names a put uses.

### Runtime path

```
openAll / put / enable -> openOne -> movePlain -> keepSecrets -> vault.set + collection.put -> openRecord (values resolved) -> adapter.open
subscribe -> connectorRow -> writeOnlyHeld + plainHeld -> { "$secret": name } or "<set>"
```

### Gaps

- The WhatsApp schema did not mark its three credentials secret.
- A record that holds a plain value of a secret field stayed that way, and a read answered the value.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Mark `token`, `appSecret` and `verifyToken` `secret: true`, as Instagram does | Softov, 2026-12-26, through the coordinator | 01 |
| The channel moves a plain value of any adapter's secret field when it opens the record, once, through `keepSecrets` | Softov, 2026-12-26, through the coordinator | 01 |
| The log names the connector and the fields, never a value, and quotes only the host's own refusal | Softov, 2026-12-26, through the coordinator | 01 |
| A vault that refuses leaves the value in the record, the connector opens, and a `plain-secret` warning asks for a save | Softov, 2026-12-26, through the coordinator | 01 |
| A read answers a moved field as its `{ "$secret": name }` reference, and a plain value as `<set>` | Softov, 2026-12-26: show what the source holds; (defaulted: `<set>`, the marker a `writeOnly` value already reads as); Softov, 2026-12-27, told `<set>` marks a plain value not yet in the vault: "ok" | 01 |
| A put that sends `<set>` or an empty field for a plain value keeps that value and moves it | `(defaulted: a client sends back what it was shown)` | 01 |
| A record that is off moves its plain values too, and is not opened | `(defaulted: the move reads no secret, so the closed state gains nothing from waiting)` | 01 |
| A connector whose adapter nobody registers answers every string of its config as `<set>` | `(defaulted: the most closed option, since no schema says which field is secret)` | 01 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - secrets move to the vault](task-01-secrets-move-to-the-vault.md) | done | - |

## Risks and tradeoffs

- A client that knows only references reads `<set>` as a value - a put that sends it back keeps the held value instead.
- An unregistered adapter's connector hides every plain field - it is `unavailable`, and a put waits for its plugin anyway.

## Resume state

- **Done so far:** task 01, 2026-12-26.
- **Next action:** none.
- **Watch out for:** a record moves only when it is opened, so a read before the first open answers `<set>`.

## Final verification checklist

- [x] `packages/whatsapp/test/whatsapp.test.ts` and `packages/sdk/test/connectors-channel.test.ts` pass.
- [x] `pnpm typecheck` and `pnpm build` pass.
