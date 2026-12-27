---
title: An Instagram account is a connector that messages, publishes, moderates and reports - implemented
date: 2026-12-26
refs:
  - git://8fc5e2c11
  - "[code://packages/instagram/src/plugin.ts](../../../../packages/instagram/src/plugin.ts)"
  - "[code://packages/instagram/src/publisher.ts](../../../../packages/instagram/src/publisher.ts)"
  - "[code://packages/instagram/src/extras.ts](../../../../packages/instagram/src/extras.ts)"
---

`@ahpd/instagram` connects one professional Instagram account per connector, on Unified Login, Instagram Login or Facebook Login, with a pasted token. The plugin refreshes an Instagram Login token. Its direct messages reach the messaging inbox, and comments, mentions, story replies and live comments fire the `instagram` trigger. An agent moderates comments, reads media and insights, and publishes images, reels, stories and carousels through a publish job that survives a restart. A WhatsApp connector now checks each change with its own secret, and its file access is a setting.

## What was built

- [`code://packages/instagram/src/graph.ts`](../../../../packages/instagram/src/graph.ts) - the Graph client for both hosts: error codes, the per-account limiter, the usage header, `GET` retries, the token exchange and refresh, the resumable upload.
- [`code://packages/instagram/src/webhook.ts`](../../../../packages/instagram/src/webhook.ts) - the handshake, the signature and the parser of messages, echoes, reactions, reads, standby, handovers, comments, live comments and mentions.
- [`code://packages/instagram/src/adapter.ts`](../../../../packages/instagram/src/adapter.ts) - the form and 23 actions, each with its setups, permission and effect; `actions(connector)` and the audit targets.
- [`code://packages/instagram/src/driver.ts`](../../../../packages/instagram/src/driver.ts) - the `messaging.platform` driver: a 24-hour window with no templates, 3 buttons and 13 quick replies.
- [`code://packages/instagram/src/plugin.ts`](../../../../packages/instagram/src/plugin.ts) - the wiring: the check, a duplicate account refused, `subscribed_apps` on open, the token refresh and its write-back, the route and the trigger type.
- [`code://packages/instagram/src/media.ts`](../../../../packages/instagram/src/media.ts) - the files served at `/plugins/instagram/media/<token>`, taken only inside `call.files`.
- [`code://packages/instagram/src/publisher.ts`](../../../../packages/instagram/src/publisher.ts) - `publish_media`, `list_publications` and `get_publishing_limit`, and the recovery of a publish job.
- [`code://packages/instagram/src/extras.ts`](../../../../packages/instagram/src/extras.ts) - `delete_media`, `like`, `search_hashtag`, `discover_business`, `list_live_media` and `set_ice_breakers`.
- Task 05 added Unified Login. The check finds the account the system user reaches, and names a token, an app or a Page that does not fit.
- Task 06 keeps `simulate_inbound` to simulate connectors, learns the media origin only from a signed entry, and streams served media.
- [`code://packages/whatsapp/src/plugin.ts`](../../../../packages/whatsapp/src/plugin.ts) and [`code://packages/whatsapp/src/adapter.ts`](../../../../packages/whatsapp/src/adapter.ts) - the per-connector secret and the `files` setting.

## Verified

- `packages/instagram/test/instagram.test.ts`: 39 tests against a fake Graph API, 10 of them for task 05.
- `packages/whatsapp/test/whatsapp.test.ts`: 9 tests.
- `pnpm typecheck`, `pnpm build` and `pnpm test` pass: 816 test files, 12721 tests, 71 skipped.
- No live check against Meta ran. They wait in [the pending checks](../../../pending/instagram-connector-checks.md).

## Departures from the plan

- Task 04 ran on lane A's action effects, merged from `feat/instagram-host`, so `delete_comment` and `delete_media` are `destructive` now rather than later.
- A publish job keeps the call's `caller`, which lane A's audit work added to `ActionCall`.
- A local video on Facebook Login is uploaded as bytes, and is not served.
- The audit view on the connector was not built; see [deferred.md](deferred.md).

## Left for later

- What waits is in [deferred.md](deferred.md).
