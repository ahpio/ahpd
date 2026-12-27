---
title: Bots delegate on save
status: done
depends:
  - task-01-the-host-call.md
layer: "packages/bot"
refs:
  - "[code://packages/bot/src/commands.ts](../../../../packages/bot/src/commands.ts) - x-ahpd/bots/put and remove"
  - "[code://packages/bot/src/provider.ts](../../../../packages/bot/src/provider.ts) - the bot:// write and delete"
  - "[code://packages/bot/src/bottools.ts](../../../../packages/bot/src/bottools.ts) - bot tools that get ToolCall.proof"
---

## Objective

A save of a bot by its owner, or a bot tool call in the owner's talk, makes sure the bot's `session:create` delegation exists.
Deleting the bot removes it.

## Files

- `UPDATE: packages/bot/src/plugin.ts` - delegate after a save and on a bot tool call with a proof, undelegate on remove, and a failed private session's problem line that says to save the bot once.
- `UPDATE: packages/bot/src/commands.ts` - pass the method's proof to the save.
- `UPDATE: packages/bot/src/provider.ts` - pass the write's proof to the save.
- `CREATE: packages/bot/test/bot-delegation.test.ts` - save makes it, a second save keeps one, delete removes it, a wake with none says to save.
- `UPDATE: docs/plugins/BOTS.md` - what the delegation is and when it is made.

## Steps

1. Delegate `bot:<slug>` with `session:create` for the bot's owner when a save or a bot tool call carries a proof.
2. Undelegate the subject when a person deletes the bot.
3. Say in the problem line of a failed private session that the owner should save the bot once.
4. Write the tests and the docs.

## Validation

- `node tools/test-run.mjs bot` passes.
