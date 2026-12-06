---
title: A bot posts into its group
status: todo
depends:
  - task-02-a-group-chat-is-a-session.md
layer: "packages/bot"
refs:
  - "[code://packages/bot/src/post.ts#L44-L97](../../../../packages/bot/src/post.ts#L44-L97) - `post_message`, which gains `chat`"
---

## Objective

`post_message` takes an optional `chat`. A bot posts into that group's chat only where it is a member; with no `chat`, it posts into its Front as today.

## Files

- `UPDATE: packages/bot/src/post.ts:44-97` - the `chat` input, its check and the post into the group.
- `UPDATE: packages/bot/src/group.ts` - a turn of the bot's own in the group, for a post.
- `UPDATE: packages/bot/test/bot-post.test.ts` - the cases of `chat`.

## Steps

1. Add `chat` to the input schema, with a description that names groups.
2. Find the calling chat's bot, as the post finds its Front today.
3. Refuse a `chat` that is no group, or not the bot's group, as text for the model.
4. Add the text to the group as a turn of the bot's own.
5. Keep the post with no `chat` as it is.

## Validation

- `packages/bot/test/bot-post.test.ts`: a member bot posts into its group.
- Cases: the tool refuses a group where the bot is no member, and a talk's chat.
- A case: a call with no `chat` posts into the Front.
- `node tools/test-run.mjs packages/bot` passes.

## Resume
