---
title: A Facebook Login connector deletes media, likes, searches and uploads video
status: todo
depends: [task-03-an-instagram-connector-publishes.md]
layer: instagram
refs:
  - "[code://.project/research/instagram-platform-capabilities.md](../../../research/instagram-platform-capabilities.md) - *Engagement*, *Publishing* and *Other capabilities found*"
---

## Objective

A Facebook Login connector runs the phase 3 actions.
They are `delete_media`, `like`, `search_hashtag`, `discover_business`, a resumable video upload, ice breakers, the Human Agent tag and Live comments.

## Files

- `UPDATE: packages/instagram/src/adapter.ts` - the actions, each refused as `unsupported` on Instagram Login where Meta has no call.
- `UPDATE: packages/instagram/src/graph.ts` - the resumable upload through `rupload.facebook.com`.
- `UPDATE: packages/instagram/src/webhook.ts` - `live_comments` as the `live_comment` event.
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
