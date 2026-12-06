---
title: A bot makes a group
status: todo
depends:
  - task-02-a-group-chat-is-a-session.md
layer: "packages/bot"
refs:
  - "[code://packages/bot/src/bottools.ts#L112-L178](../../../../packages/bot/src/bottools.ts#L112-L178) - `actingOf` and `answer`, the owner-and-talker check and its log line"
  - "[code://packages/bot/src/bottools.ts#L180-L213](../../../../packages/bot/src/bottools.ts#L180-L213) - `bot_create`, the opt-in tool `group_create` copies"
  - "[code://packages/bot/src/plugin.ts#L858-L859](../../../../packages/bot/src/plugin.ts#L858-L859) - where the plugin registers the bot tools"
---

## Objective

A Back calls `group_create` to make a group chat. The call runs only where both the bot's owner and the person talking may create a session. The group is the owner's, with the bot as a member.

## Files

- `UPDATE: packages/bot/src/bottools.ts` - `groupCreate`, with the owner-and-talker check of `actingOf`.
- `UPDATE: packages/bot/src/group.ts` - make a group for a bot: its owner, its title, the bot as a member.
- `UPDATE: packages/bot/src/wake.ts` - name `group_create` where the bot's `tools` names it.
- `UPDATE: packages/bot/src/plugin.ts:858-859` - register `group_create` beside the bot tools.
- `UPDATE: packages/bot/test/bot-tools.test.ts` - the cases of `group_create`.

## Steps

1. Reuse `actingOf` for the owner's and the talker's grants.
2. Ask both for `session:create`, and refuse with a sentence where either lacks it.
3. Make the group with the bot's owner as its owner, and the bot in its bots.
4. Take a title and the first people for `members` as inputs.
5. Mark the tool `optIn: true`, and name it in a Back's `tools` only where the bot's `tools` names it.
6. Write the call's log line through `answer`, as the bot tools do.

## Validation

- `packages/bot/test/bot-tools.test.ts`: a Back makes a group owned by its owner, with itself as a member.
- Cases: the tool refuses a talker without `session:create`, and an owner without it.
- A case checks that a session that names no `group_create` is not offered it.
- `node tools/test-run.mjs packages/bot` passes.

## Resume
