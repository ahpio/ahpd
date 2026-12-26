---
title: A Facebook Login connector deletes media, likes, searches and uploads video
status: done
depends: [task-03-an-instagram-connector-publishes.md]
layer: instagram
refs:
  - "[code://.project/research/instagram-platform-capabilities.md](../../../research/instagram-platform-capabilities.md) - *Engagement*, *Publishing* and *Other capabilities found*"
---

## Objective

A Facebook Login connector runs the phase 3 actions.
They are `delete_media`, `like`, `search_hashtag`, `discover_business`, a resumable video upload, ice breakers, the Human Agent tag and Live comments.

## Files

- `CREATE: packages/instagram/src/extras.ts` - the actions, each refused as `unsupported` on Instagram Login where Meta has no call.
- `UPDATE: packages/instagram/src/adapter.ts` - each action's effect, the actions a connector runs, the ids a call touched and `humanAgent`.
- `UPDATE: packages/instagram/src/publisher.ts` - a local video on Facebook Login goes to a resumable container.
- `UPDATE: packages/instagram/src/graph.ts` - the resumable upload through `rupload.facebook.com`.
- `UPDATE: packages/instagram/src/webhook.ts` - `live_comments` as the `live_comment` event, done in task 02.
- `UPDATE: packages/instagram/test/instagram.test.ts` - each action against the fake Graph API.

## Steps

1. Add `delete_media`, `like` with its 50 in 5 seconds limit, `search_hashtag` and `discover_business`.
2. Add a resumable video upload for `publish_media` on Facebook Login.
3. Add `set_ice_breakers`, and `humanAgent` on `send_message`.
4. Fire `live_comment` from the `live_comments` field.
5. Declare a `destructive` effect on `delete_media` and `delete_comment` once the host has action effects.

## Validation

- `pnpm test packages/instagram`.

## Resume

Done 2026-12-26, on lane A's action effects, merged from `feat/instagram-host`. The choices:

- Every action declares an effect. `delete_comment` and `delete_media` are `destructive`, so the host asks before each.
- The adapter answers `actions(connector)` from each action's setups, so a Facebook Login action is not offered on Instagram Login.
- Each call names the ids in its input and answer for the audit: never text.
- A publish job keeps the call's `caller`.
- `humanAgent` is refused when the caller's `via` is `automation`, `bot` or `plugin`. Meta allows the tag only for a person's reply.
- Live comments fire `live_comment`, and `list_live_media` finds the broadcast. A reply to one is `create_comment` on the live media.
- A local video on Facebook Login goes as bytes to `rupload.facebook.com`, and is not served. A restart sends the bytes again when the upload did not finish.
- The ice breakers path and the `HUMAN_AGENT` request shape are not settled by a Meta page. They wait in [the pending checks](../../../pending/instagram-connector-checks.md).
