---
title: A blind bot sees no other bot - implemented
date: 2026-12-22
refs:
  - "[code://packages/sdk/src/host/tooling.ts](../../../../packages/sdk/src/host/tooling.ts)"
  - "[code://packages/bot/src/plugin.ts](../../../../packages/bot/src/plugin.ts)"
  - "[code://packages/sdk/test/session-seats.test.ts](../../../../packages/sdk/test/session-seats.test.ts)"
  - "[code://packages/bot/test/bot-seats.test.ts](../../../../packages/bot/test/bot-seats.test.ts)"
---

A bot is a blind seat unless its `readsBots` is `true`.
Its sessions and the sessions of its owner's other bots do not see each other in the session tools, whatever the owner may open.

## What was built

- [`code://packages/sdk/src/host/tooling.ts`](../../../../packages/sdk/src/host/tooling.ts) - `seatShut`, which `mayOpen` asks after the group check.
- `PluginHost.seatReads(participant, reads)`, of the plugin's own kind, which sets `HostContext.seeingSeats`.
- [`code://packages/bot/src/plugin.ts`](../../../../packages/bot/src/plugin.ts) - `seat`, called at load and at make for a bot that sees, at each change of `readsBots`, and at remove.
- `readsBots` in the bot record, its schema and its store.

## Verified

- Three of the five host cases fail without `seatShut`.
- The five host cases and the three plugin cases pass.
- `pnpm typecheck` passes.
- In `packages/sdk` and `packages/bot`, 11 cases in 8 files fail on main as well, and none of them is about sessions of bots.

## Departures from the plan

- none.

## Left for later

- A refusal names `session:others`, which does not say that a blind seat is why.
