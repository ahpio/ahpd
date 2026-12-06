---
title: A bot posts into its group
status: todo
depends:
  - task-09-a-plugin-posts-for-its-members.md
layer: "packages/bot"
refs:
  - "[code://packages/bot/src/post.ts#L44](../../../../packages/bot/src/post.ts#L44) - `post_message`, which gains `chat`"
---

## Objective

`post_message` takes an optional `chat`. A bot posts into that group with `groupPost` only where it is a participant. With no `chat`, it posts into its Front as today.

## Files

- `UPDATE: packages/bot/src/post.ts:44` - the `chat` input, its check and the post through `groupPost`.
- `UPDATE: packages/bot/test/bot-post.test.ts` - the cases of `chat`.

## Steps

1. Add `chat` to the input schema, with a description that names groups.
2. Find the calling chat's bot, as the post finds its Front today.
3. Refuse a `chat` that is no group, or whose list does not name `bot:<slug>`, as text for the model.
4. Refuse a group whose owner may not read the bot.
5. Post with `groupPost` as `bot:<slug>`.
6. Keep the post with no `chat` as it is.

## Validation

- `packages/bot/test/bot-post.test.ts`: a bot participant posts into its group, as `bot:<slug>`.
- Security cases: the tool refuses a group where the bot is no participant, and a talk's chat.
- A case: a call with no `chat` posts into the Front.
- `node tools/test-run.mjs packages/bot` passes.

## Resume
