---
title: A mention wakes the bot
status: todo
depends:
  - task-02-a-group-chat-is-a-session.md
  - task-07-a-bots-group-settings.md
layer: "packages/bot"
refs:
  - "[code://packages/bot/src/plugin.ts#L72-L81](../../../../packages/bot/src/plugin.ts#L72-L81) - the option defaults, where `mentionDelay` and `wakeMessages` go"
  - "[code://packages/bot/src/template.ts#L37-L77](../../../../packages/bot/src/template.ts#L37-L77) - the templates and their read"
  - file:///home/softov/.config/ahpd/templates/bots/wake-mention.md - the example text and its words
---

## Objective

`@<slug>` of a bot member in a group starts a wait of `mentionDelay` seconds, which a new mention restarts. When it ends, the bot's private session gets `wake-mention.md`, filled with the group and its last `wakeMessages` messages.

## Files

- `CREATE: packages/bot/src/mention.ts` - find mentions, hold one wait per group and bot, fill the template.
- `UPDATE: packages/bot/src/template.ts:37-77` - `DEFAULT_WAKE_MENTION`, written at load with the other templates.
- `UPDATE: packages/bot/src/plugin.ts:72-81` - `mentionDelay: 10` and `wakeMessages: 20`, read and checked.
- `CREATE: packages/bot/test/bot-mention.test.ts` - the cases of a mention.

## Steps

1. Take `DEFAULT_WAKE_MENTION` from the example file, with its words.
2. Find `@<slug>` only for a bot that is a member of the group.
3. Start a wait of the bot's `mentionDelay`, else the option's, and restart it on a new mention.
4. Fill the template with the group URI, the sender, the time and the bot's last `wakeMessages`, else the option's.
5. Send the filled text to the bot's private session.
6. Clear every wait when the plugin closes.

## Validation

- `packages/bot/test/bot-mention.test.ts`: one mention wakes once after the delay; two mentions 3 s apart wake once.
- A case checks that a bot's own `mentionDelay` wins over the option.
- Cases: a slug that is no member wakes nothing; a message with no mention wakes nothing.
- Security cases: a message that asks the bot to change a bot or its files reaches only the template's text.
- A security case: a mention in a code span still wakes, and its text stays inside the messages block.
- `node tools/test-run.mjs packages/bot` passes.

## Resume
