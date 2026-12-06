---
title: The docs name group chats
status: todo
depends:
  - task-03-a-mention-wakes-the-bot.md
  - task-04-a-bot-posts-into-its-group.md
  - task-07-a-bots-group-settings.md
layer: "docs, .project"
refs:
  - "[code://docs/plugins/BOTS.md](../../../../docs/plugins/BOTS.md) - the bot plugin's page"
  - "[code://docs/sdk/SESSIONS.md#L198-L213](../../../../docs/sdk/SESSIONS.md#L198-L213) - session grants, which gain members"
  - "[code://.project/specs/bots.md](../../../specs/bots.md) - the bots spec"
  - "[code://.project/plans/bots/00-bots.md](../00-bots.md) - the domain reference"
---

## Objective

The docs, the spec and the domain reference say what a group is and who sees it. They say how a mention wakes a bot, and how a bot posts.

## Files

- `UPDATE: docs/plugins/BOTS.md` - groups, mentions, the two options, the bot's three group fields and `post_message`'s `chat`.
- `UPDATE: docs/sdk/SESSIONS.md:198-213` - a session's members and what they may do.
- `UPDATE: .project/specs/bots.md` - scenarios "A group chat", "A mention wakes a bot" and "A bot posts into a group".
- `UPDATE: .project/plans/bots/00-bots.md` - the glossary's group and member, and the known gaps.
- `UPDATE: docs/updates/v0_17.md` - one line, or the next release's file where one exists.

## Steps

1. Write the group, its members and its bots in `docs/plugins/BOTS.md`.
2. Write the member rule in `docs/sdk/SESSIONS.md`.
3. Add the three scenarios to the spec.
4. Add "group" and "member" to the domain glossary, and remove the line from *Known gaps*.
5. Run the prose linter on the `.project` files.

## Validation

- `node tools/test-run.mjs packages/bot` passes, `bot-docs.test.ts` among them.
- The prose linter reports nothing on the `.project` files.

## Resume
