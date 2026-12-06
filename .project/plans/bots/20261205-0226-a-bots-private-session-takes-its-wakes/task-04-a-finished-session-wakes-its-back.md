---
title: A finished session wakes its Back
status: todo
depends:
  - task-02-wake-templates-ship-as-defaults.md
  - task-03-a-plugin-hears-a-child-finish.md
layer: "packages/bot"
refs:
  - "[code://packages/sdk/src/tools/session.ts#L438-L450](../../../../packages/sdk/src/tools/session.ts#L438-L450) - `delegated`, the source chat a child's first message names"
  - "[code://packages/bot/src/plugin.ts#L842-L860](../../../../packages/bot/src/plugin.ts#L842-L860) - the plugin's `host.on` handlers, where `child_finished` joins"
  - "[code://packages/bot/src/wake.ts#L551-L560](../../../../packages/bot/src/wake.ts#L551-L560) - `pending`, the queued message a wake becomes"
---

## Objective

When a session that a bot's Back started finishes, the bot plugin sends the filled `wake-finished.md` to that Back. The Back posts into its Front, in a talk or in the private session.

## Files

- `UPDATE: packages/bot/src/plugin.ts:842-860` - handle `child_finished` for a parent that is a talk or a private session.
- `UPDATE: packages/bot/src/wake.ts` - `finished(session, child)`: find the Back, fill the template, queue the message.
- `UPDATE: packages/bot/test/bot-wake.test.ts` - the cases of the finished-session wake.

## Steps

1. Read how an `independent` session records its creator, and note it in this task's *Resume*.
2. Ignore a `child_finished` whose parent is not a `bot-chat` session.
3. Find the Back from the child's delegation source chat, else the Back of the parent's default Front.
4. Fill `wake-finished.md` with the child's URI, title, status and the time.
5. Send it as a queued message to that Back, as `pending` does.
6. Send one message for each event, so two finishes give two wakes.

## Validation

- `packages/bot/test/bot-wake.test.ts`: a child of a talk's Back wakes that Back.
- Cases: a child of the private session wakes its Back; a child of another session wakes nothing.
- A case checks that two finishes together queue two messages.
- `node tools/test-run.mjs packages/bot` passes.

## Resume
