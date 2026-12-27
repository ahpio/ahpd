---
title: A WhatsApp or Instagram connector shows its account - implemented
date: 2026-12-26
refs:
  - "[code://packages/instagram/src/profile.ts](../../../../packages/instagram/src/profile.ts)"
  - "[code://packages/whatsapp/src/profile.ts](../../../../packages/whatsapp/src/profile.ts)"
  - "[code://packages/sdk/src/plugins/view.ts](../../../../packages/sdk/src/plugins/view.ts)"
---

A WhatsApp or Instagram connector shows an Account view beside Webhook activity, with the picture, the name and what Meta says of the account.
A connector or an agent may now show a view on a second surface, `webhook`, and any view may draw a picture with `Image`.

## What was built

- [`code://packages/sdk/src/plugins/view.ts`](../../../../packages/sdk/src/plugins/view.ts) - `RECORD_SURFACES` (`main`, `webhook`), the `Image` kind with `url`, `variant` and `label`.
- [`code://packages/instagram/src/profile.ts`](../../../../packages/instagram/src/profile.ts) - the Instagram account view and its reads for the three setups.
- [`code://packages/whatsapp/src/profile.ts`](../../../../packages/whatsapp/src/profile.ts) - the WhatsApp account view: the number and the business profile.

## Verified

- The sdk view, validate, connectors and agents channel tests pass.
- 8 Instagram and 3 WhatsApp account view cases pass against a fake Graph API.
- Nothing was called on Meta's live API; the pending checks hold the live runs.

## Departures from the plan

- The picture is not served by a plugin route. A route is not told who calls, so it could not be gated as the view is. The picture is a `data:` URL in the view's data, at most 40 KiB.

## Left for later

- A picture past 40 KiB - see [deferred.md](deferred.md).

## Changed after

Softov, 2026-12-26: the account moved to `main`, as the Claude and Dev Tunnels connectors show theirs, and Webhook activity moved to a `webhook` surface. The second surface is `webhook`, not `account`.
