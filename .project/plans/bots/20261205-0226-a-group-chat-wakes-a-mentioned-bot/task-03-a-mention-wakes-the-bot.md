---
title: A mention wakes the bot
status: todo
depends:
  - task-09-a-plugin-posts-for-its-members.md
  - task-07-a-bots-group-settings.md
layer: "packages/bot"
refs:
  - "[code://packages/bot/src/plugin.ts#L78-L88](../../../../packages/bot/src/plugin.ts#L78-L88) - the option defaults, where `mentionDelay` and `wakeMessages` go"
  - "[code://packages/bot/src/template.ts#L117-L156](../../../../packages/bot/src/template.ts#L117-L156) - the wake templates, which `wake-mention.md` joins"
  - "[code://packages/bot/src/private.ts](../../../../packages/bot/src/private.ts) - `privateSessions.wake`, where the filled text goes"
  - "[code://packages/sdk/src/types/events.ts#L219-L229](../../../../packages/sdk/src/types/events.ts#L219-L229) - `MessageEvent`, which the plugin hears for a group's message"
  - file:///home/softov/.config/ahpd/templates/bots/wake-mention.md - the example text and its words
---

## Objective

`@<slug>` of a member bot in a group starts a wait of `mentionDelay` seconds, which a new mention restarts. When it ends, the bot's private session gets `wake-mention.md`, filled with the group and its last `wakeMessages` messages.

## Files

- `CREATE: packages/bot/src/mention.ts` - find mentions, hold one wait per group and bot, fill the template.
- `UPDATE: packages/bot/src/template.ts:117-156` - `WAKE_MENTION` and `DEFAULT_WAKE_MENTION`, written at load with the other templates.
- `UPDATE: packages/bot/src/plugin.ts:78-88` - `mentionDelay: 10` and `wakeMessages: 20`, read and checked, and the `message` listener.
- `CREATE: packages/bot/test/bot-mention.test.ts` - the cases of a mention.

## Steps

1. Take `DEFAULT_WAKE_MENTION` from the example file, with its words.
2. Hear `message`, and ask `groupMembers` for its session; a session that is no group wakes nothing.
3. Find `@<slug>` only for a `bot:<slug>` the list names, and only for a bot the group's owner may read.
4. Start a wait of the bot's `mentionDelay`, else the option's, and restart it on a new mention.
5. Fill the template with the group URI, the sender, the time and the last `wakeMessages` from `groupMessages`.
6. Send the filled text to the bot's private session.
7. Clear every wait when the plugin closes.

## Validation

- `packages/bot/test/bot-mention.test.ts`: one mention wakes once after the delay; two mentions 3 s apart wake once.
- A case checks that a bot's own `mentionDelay` and `wakeMessages` win over the options.
- Cases: a slug that is no member wakes nothing; a message with no mention wakes nothing.
- A security case: a bot the group's owner may not read wakes nothing, though the list names it.
- Security cases: a message that asks the bot to change a bot or its files changes nothing.
- A security case: such a message reaches the bot only inside the template's messages block.
- A security case: a mention in a code span still wakes, and its text stays inside the messages block.
- `node tools/test-run.mjs packages/bot` passes.

## Resume
