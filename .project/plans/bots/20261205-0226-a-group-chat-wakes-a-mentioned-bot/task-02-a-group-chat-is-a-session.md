---
title: A group chat is a session of the bot plugin
status: todo
depends:
  - task-01-a-session-keeps-its-members.md
layer: "packages/bot"
refs:
  - "[code://packages/bot/src/chat.ts#L572](../../../../packages/bot/src/chat.ts#L572) - `botChatAgent`, the no-model agent to copy"
  - "[code://packages/bot/src/names.ts#L181](../../../../packages/bot/src/names.ts#L181) - `FrontSessions`, the row form the group's bots copy"
  - "[code://packages/bot/src/plugin.ts](../../../../packages/bot/src/plugin.ts) - where the plugin registers its agents"
---

## Objective

The bot plugin serves `bot-group`, an agent with no model that declares members. A person makes a group with `createSession`, and the owner adds people and bots to it.

## Files

- `CREATE: packages/bot/src/group.ts` - the `bot-group` agent: chats, its log, its bots.
- `UPDATE: packages/bot/src/names.ts:181` - the row of each group's bots.
- `UPDATE: packages/bot/src/plugin.ts` - register `bot-group`.
- `CREATE: packages/bot/test/bot-group.test.ts` - the cases of a group.

## Steps

1. Copy the parts of `botChatAgent` a group needs: no model, a log, turns from each member.
2. Declare `members: true` on the agent.
3. Keep the group's bots in a row, changed only by the session's owner.
4. Refuse a bot that the owner may not read.
5. Record each message with the member who sent it.

## Validation

- `packages/bot/test/bot-group.test.ts`: the owner makes a group and adds a bot, and the log keeps each message's sender.
- Cases: a member cannot add a bot, and the agent refuses a bot the owner may not read.
- `node tools/test-run.mjs packages/bot` passes.

## Resume
