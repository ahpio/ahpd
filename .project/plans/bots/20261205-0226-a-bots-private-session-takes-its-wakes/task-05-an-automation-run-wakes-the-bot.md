---
title: An automation's run wakes the bot
status: blocked
depends:
  - task-01-each-bot-has-one-private-session.md
  - task-02-wake-templates-ship-as-defaults.md
layer: "packages/bot, packages/sdk"
refs:
  - "[code://packages/bot/src/chat.ts#L1517-L1562](../../../../packages/bot/src/chat.ts#L1517-L1562) - `create`, which a run on `bot-chat` reaches"
  - "[code://packages/sdk/src/types/agent.ts#L366-L500](../../../../packages/sdk/src/types/agent.ts#L366-L500) - `Start`: no `reader` for an automation's start"
  - "[code://packages/sdk/src/types/automations.ts#L140-L218](../../../../packages/sdk/src/types/automations.ts#L140-L218) - what a run's session is started with"
---

## Objective

An automation whose session template names the `bot-chat` agent and a bot sends its message, filled into `wake-automation.md`, to that bot's private session. Blocked on open question 1 of the plan: whether the host still makes the run's own session.

## Files

- `UPDATE: packages/bot/src/chat.ts:1517-1562` - tell a run's start apart, and send its message to the private session.
- `UPDATE: packages/bot/test/bot-chat.test.ts` - the cases of a run.

## Steps

1. Ask open question 1 of the plan, and stop until Softov answers it.
2. Read how a run reaches `create`, and which field tells it apart from a person's start.
3. Fill `wake-automation.md` with the automation, its event, the time and the run's text.
4. Send the filled text to the bot's private session.
5. Build the run's own session as the answer to open question 1 says.

## Validation

- `packages/bot/test/bot-chat.test.ts`: a run on `bot-chat` with a bot reaches the private session.
- Cases: a person's start is still a talk, and `create` refuses a run that names no bot, as today.
- `node tools/test-run.mjs packages/bot` passes.

## Resume
