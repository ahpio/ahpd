---
title: A WhatsApp webhook delivery passes when any connector's app secret signs it
status: open
date: 2026-12-26
severity: major
blocks: []
refs:
  - "[code://packages/whatsapp/src/plugin.ts#L149-L153](../../packages/whatsapp/src/plugin.ts#L149-L153) - the signature is checked against every connector's secret"
  - "[code://packages/whatsapp/src/plugin.ts#L181](../../packages/whatsapp/src/plugin.ts#L181) - every event of the body is then parsed and ingested"
  - "[code://.project/briefs/an-instagram-connector.md](../briefs/an-instagram-connector.md) - the Instagram connector, whose plan fixes this"
  - git://81df1c4f0 - the change that added the webhook check
  - git://7b3ce808b - main when the problem was read
---

## Symptom

Two connectors use two Meta apps: team A's number with secret A, and team B's number with secret B.
A body signed with secret A that names team B's `phone_number_id` is accepted.
Its messages are ingested on team B's connector.

## Cause

The route accepts the body when `allConnectors.some(...)` verifies the signature.
It does not check that the secret belongs to the connector each event is for.

## Impact

Anyone who holds one connector's app secret can put messages, statuses and reactions into another owner's conversations.
A flow or a bot on that connector then answers them and may run tools as its owner.
A host with one operator and one Meta app is not affected.

## Workaround

Use one Meta app for every WhatsApp connector on a host, or one host per team.

## Fix

Softov, 2026-12-26: fix it within the Instagram connector's plan.
Candidates, none chosen yet:

- Group the body's entries by the connector they name, and ingest an entry only when that connector's own secret verifies the body.
- Refuse the whole body when one entry names a connector whose secret does not verify it.
- Keep the Meta parsing in each plugin, copied, and put only a generic HMAC check in the SDK for messaging plugins.
