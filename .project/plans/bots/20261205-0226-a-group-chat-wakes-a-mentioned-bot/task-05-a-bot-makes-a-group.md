---
title: A bot makes a group
status: blocked
depends:
  - task-02-a-group-chat-is-a-session.md
layer: "packages/bot"
refs:
  - "[code://packages/bot/src/post.ts#L44-L97](../../../../packages/bot/src/post.ts#L44-L97) - an opt-in host tool of the bot plugin"
---

## Objective

A bot makes a group chat, as a person does. Blocked on open question 1 of the plan: how a bot makes one.

## Files

- `UPDATE: packages/bot/src/group.ts` - make a group for a bot, as the answer says.
- `UPDATE: packages/bot/test/bot-group.test.ts` - the cases of a bot's group.

## Steps

1. Ask open question 1 of the plan, and stop until Softov answers it.
2. Make the group with the bot's owner as its owner, and the bot as a member.
3. Refuse it where the bot's owner may not create a session.

## Validation

- `packages/bot/test/bot-group.test.ts`: a bot makes a group owned by its owner, with itself as a member.
- `node tools/test-run.mjs packages/bot` passes.

## Resume
