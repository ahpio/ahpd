---
title: A Back starts in the bot's mode
status: todo
depends:
  - task-01-a-bot-names-its-backs-mode.md
  - task-04-a-back-takes-a-config-change.md
layer: "packages/bot"
refs:
  - "[code://packages/bot/src/wake.ts#L488-L532](../../../../packages/bot/src/wake.ts#L488-L532) - `backOf`, where the Back starts"
  - "[code://packages/bot/src/wake.ts#L465-L478](../../../../packages/bot/src/wake.ts#L465-L478) - `currentBack`, which starts a new Back on an agent change"
  - "[code://packages/bot/src/plugin.ts#L72-L81](../../../../packages/bot/src/plugin.ts#L72-L81) - the option defaults"
  - "[code://packages/bot/src/plugin.ts#L482-L487](../../../../packages/bot/src/plugin.ts#L482-L487) - how an option is read and checked"
  - "[code://packages/sdk/src/types/plugin.ts#L187-L233](../../../../packages/sdk/src/types/plugin.ts#L187-L233) - `ChatRequest.config`"
  - "[code://packages/bot/src/names.ts#L245](../../../../packages/bot/src/names.ts#L245) - `CurrentBacks`, the row of each Front's Back, which gains the mode the plugin last set"
---

## Objective

`backOf` starts a Back in the bot's mode, else the plugin option's, else `auto` for a Back no person watches. A mode the harness does not offer is not passed. A mode edit reaches a running Back as a config change at its next message.

## Files

- `UPDATE: packages/bot/src/wake.ts:488-532` - resolve the mode and pass it in `config`.
- `UPDATE: packages/bot/src/wake.ts:465-478` - set a running Back's mode where the record's mode changed since the plugin last set it.
- `UPDATE: packages/bot/src/names.ts:245` - the mode the plugin last set, in each Front's row.
- `UPDATE: packages/bot/src/plugin.ts:72-81` - the option `permissionMode`, with no default value.
- `UPDATE: packages/bot/src/plugin.ts:482-487` - read the option, and log a problem for a value that is not a string.
- `UPDATE: packages/bot/test/bot-wake.test.ts` - the cases of the mode.

## Steps

1. Add a `watched` input to `backOf`, true for a talk's Back.
2. Resolve the mode: the record's `permissionMode`, else the option, else `auto` where `watched` is false.
3. Find how a client reads an agent's `permissionMode` values, and read them the same way here.
4. Pass `config: { permissionMode }` only where the harness offers the value.
5. Start the Back with no mode where the plugin cannot read the values.
6. Keep in the Front's row the mode the plugin set at the start.
7. At the next message, send `chat/configChanged` with the record's mode where it differs from the row's.
8. Leave a mode the person set on the Back alone while the record's mode stays the same.
9. Leave the agent and model change to `agentChange`, as it is.

## Validation

- `packages/bot/test/bot-wake.test.ts`: the record's mode wins over the option.
- Cases: the option applies where the record names none; a watched Back that names none gets no mode.
- Cases: `auto` for an unwatched Back that names none; a value the harness does not offer is not passed.
- Cases: a mode edit reaches a running Back at its next message.
- Cases: a person's own change stays until the record's mode changes.
- `node tools/test-run.mjs packages/bot` passes.

## Resume
