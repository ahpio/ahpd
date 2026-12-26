---
title: A WhatsApp connector keeps its secrets in plain text and serves them to its readers
status: open
date: 2026-12-26
severity: major
blocks: []
refs:
  - git://4e9a033f1 - the branch when the problem was read
  - "[code://packages/whatsapp/src/adapter.ts#L780-L782](../../packages/whatsapp/src/adapter.ts#L780-L782) - `token`, `appSecret` and `verifyToken`, marked `format: 'password'` and not `secret: true`"
  - "[code://packages/sdk/src/connectors/channel.ts#L634-L645](../../packages/sdk/src/connectors/channel.ts#L634-L645) - `connectorRow`, which holds back only a `writeOnly` value"
  - "[code://packages/instagram/src/adapter.ts#L201-L204](../../packages/instagram/src/adapter.ts#L201-L204) - the same three fields marked `secret: true`"
---

## Symptom

Each WhatsApp connector record in `<configDir>/connectors/<id>.json` holds `token`, `appSecret` and `verifyToken` as plain strings.
The Instagram, Dev Tunnel and Claude sign-in records hold `{ "$secret": ... }` references in the same place.
A client that reads the connectors channel, such as ahpw, shows the access token.

## Cause

The WhatsApp adapter's schema marks the three fields `format: 'password'` only.
The host moves a field to the vault only when its schema marks it `secret`, so a put keeps the value in the record.
A read holds back only a `writeOnly` value, so it answers the value itself.
The field's description says "(stored in vault)", which is not true.

## Impact

Every person with `connector:list` on the connector reads its access token, its app secret and its verify token.
The token sends messages as the business number, and the app secret signs a webhook call the host takes as Meta's.
The values stay in plain text on disk after the schema is fixed, because only a put moves a value.

## Workaround

None.

## Fix

- Mark the three fields `secret: true`, as the Instagram adapter does.
- Move a plain value of a secret field to the vault when the connectors channel opens the record.
- Answer a plain value of a secret field as `<set>` on a read, before it moves.
