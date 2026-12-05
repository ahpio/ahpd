---
title: Each bot has one private session
status: todo
depends: []
layer: "packages/bot"
refs:
  - "[code://packages/webhook/src/plugin.ts#L235-L290](../../../../packages/webhook/src/plugin.ts#L235-L290) - `makeSession` and `session`, the plugin-owned session the private one copies"
  - "[code://packages/bot/src/names.ts#L181](../../../../packages/bot/src/names.ts#L181) - `FrontSessions`, the row form to copy"
  - "[code://packages/bot/src/wake.ts#L488-L532](../../../../packages/bot/src/wake.ts#L488-L532) - `backOf`, whose `watched` input part 1 adds"
  - "[code://packages/bot/src/chat.ts#L549-L557](../../../../packages/bot/src/chat.ts#L549-L557) - `talkFor`, which keeps a plugin's session out of the talks"
---

## Objective

The bot plugin keeps one private session for each bot, a `bot-chat` session on its own connection. A row names it, and the bot's first wake makes it. Its Back starts unwatched, so it runs in `auto` where no mode is named.

## Files

- `CREATE: packages/bot/src/private.ts` - `privateSessions`: the session of one bot, made or read from its row, and a wake sent to it.
- `UPDATE: packages/bot/src/names.ts:181` - the row of each bot's private session, beside `FrontSessions`.
- `UPDATE: packages/bot/src/wake.ts:488-532` - start a Back of the private session with `watched` false.
- `UPDATE: packages/bot/src/plugin.ts` - build `privateSessions` on the plugin's connection, and hand it to the wake.
- `CREATE: packages/bot/test/bot-private.test.ts` - the cases of the private session.

## Steps

1. Ask open question 1 of the plan, and stop until Softov answers it.
2. Add a row for each bot's private session in `names.ts`, apart from the `fronts` rows.
3. Make the session with `createSession` on the plugin's connection: provider `bot-chat`, `config: { bot }`.
4. Make it at the bot's first wake, and again where `host.sessionOwner` answers nothing.
5. Hold one making per bot, so two wakes together make one session.
6. Send a wake as a message into the session's Front, as a person's message reaches a Front.
7. Pass `watched: false` to `backOf` for a Back of the bot's private session.
8. Remove the row with the bot's other rows when a person removes the bot.

## Validation

- `packages/bot/test/bot-private.test.ts`: the first wake makes the session; the second uses it.
- Cases: two wakes together make one session; the plugin makes a lost session again; removing the bot removes the row.
- A case checks that the private session's Back starts in `auto` where the bot and the option name no mode.
- `node tools/test-run.mjs packages/bot` passes.

## Resume
