---
title: A bot's group settings are on its record
status: doing
depends: []
layer: "packages/bot"
refs:
  - "[code://packages/bot/src/record.ts#L67-L125](../../../../packages/bot/src/record.ts#L67-L125) - `BotKept`, where the three fields go"
  - "[code://packages/bot/src/provider.ts#L281-L312](../../../../packages/bot/src/provider.ts#L281-L312) - `manifest`"
  - "[code://packages/bot/src/plugin.ts#L72-L81](../../../../packages/bot/src/plugin.ts#L72-L81) - the plugin options the fields fall back to"
---

## Objective

A bot record keeps `readsGroups`, yes by default, and `mentionDelay` and `wakeMessages`, which fall back to the plugin options. A bot that does not read groups reads only the group whose mention woke it.

## Files

- `UPDATE: packages/bot/src/record.ts:67-125` - the three fields on `BotKept` and `BotDraft`.
- `UPDATE: packages/bot/src/provider.ts:281-312` - the three fields in `manifest`, with their defaults said.
- `UPDATE: packages/bot/test/bot-record.test.ts` - the cases of the three fields.

## Steps

1. Add `readsGroups` as a boolean, and treat absent as yes.
2. Add `mentionDelay` in seconds and `wakeMessages` as counts, and refuse a value under 1 with -32602.
3. Treat a blank as a clear, so the plugin option applies again.
4. Read how a private-session Back reads a group, and refuse a read of another group where `readsGroups` is false.

## Validation

- `packages/bot/test/bot-record.test.ts`: a bot keeps each field, and a blank clears it.
- Cases: the write refuses a `mentionDelay` of 0, and a bot with no `readsGroups` reads groups.
- A case checks that a bot with `readsGroups: false` reads only the group that woke it.
- `node tools/test-run.mjs packages/bot` passes.

## Resume

- **Steps 1 to 3 built on 2026-12-05.** `BotKept` and `BotDraft` hold `readsGroups`, `mentionDelay` and `wakeMessages`, and `manifest` names each with its default.
- A write refuses a count under 1, a fraction of `wakeMessages` and a `readsGroups` that is no boolean, with -32602. A blank or a null clears each field.
- A hand edit that a write would refuse drops the field, so the plugin option applies.
- `bot-record.test.ts` and `bot-provider.test.ts` hold the cases.
- **Step 4 waits** on Softov, as the plan's *Open question: a bot that reads no group* says.
