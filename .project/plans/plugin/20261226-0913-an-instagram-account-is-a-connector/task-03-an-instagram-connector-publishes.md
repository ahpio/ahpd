---
title: An Instagram connector publishes, and recovers a publish after a restart
status: done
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

Done 2026-12-26, with these choices:

- A feed video is a reel, since Meta has no other feed video; `kind: video` is read as `reel`.
- An image URL is refused by its name's extension, and a file by its first bytes. A URL with no extension goes to Meta, which refuses it with `media_rejected`.
- **Note for later:** converting an image to JPEG is phase 3 work, a host or plugin feature that WhatsApp's audio needs too. The refusal's code names the brief.
- After a restart, a container that says `PUBLISHED` is matched in the account's 10 latest media by its caption, so it is never published again.
- A job cut before its container, whose served files expired, fails and asks to publish again.
- A served file is held in memory only for a message attachment, for an hour. A post's file is read from its path, which the job keeps to serve it again after a restart.
- A file sent in a message (`send_media` with `paths`) is served the same way, for an hour.
- The job keeps no caller yet: `ActionCall` has none until the audit brief adds it.
