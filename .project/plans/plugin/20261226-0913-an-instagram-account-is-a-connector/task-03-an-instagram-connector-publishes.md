---
title: An Instagram connector publishes, and recovers a publish after a restart
status: todo
depends: [task-02-the-instagram-plugin.md]
layer: instagram
refs:
  - "[code://.project/briefs/an-instagram-connector.md](../../../briefs/an-instagram-connector.md) - *Publishing and schedules* and *Media*"
---

## Objective

`publish_media` publishes an image, a video, a reel, a story or a carousel through a publish job the plugin keeps and recovers.

## Files

- `CREATE: packages/instagram/src/publisher.ts` - the publish job.
- `CREATE: packages/instagram/src/media.ts` - the served media URL.
- `UPDATE: packages/instagram/src/adapter.ts` - `publish_media`, `list_publications` and `get_publishing_limit`.
- `UPDATE: packages/instagram/src/plugin.ts` - the media route and the recovery on start.
- `UPDATE: packages/instagram/test/instagram.test.ts` - the job's states, a crash, a restart and the media route.

## Steps

1. Read `content_publishing_limit`, and answer `quota_exhausted` when no post remains.
2. Refuse an image that is not JPEG with `media_rejected`, and leave the note for the converter.
3. Take a local file only inside `call.files`, and serve it at `/plugins/instagram/media/<token>`.
4. Keep the job in `instagram-publications`, and write the container id before `media_publish`.
5. Poll `status_code` every 5 seconds for 5 minutes, then each minute for 24 hours.
6. Publish, fire `publication_published` or `publication_failed`, and end the media token.
7. On start, resume each `publishing` job, and look for its container in the latest media first.

## Validation

- `pnpm test packages/instagram`.

## Resume
