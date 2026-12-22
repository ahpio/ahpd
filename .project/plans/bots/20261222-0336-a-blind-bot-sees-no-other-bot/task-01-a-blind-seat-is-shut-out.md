---
title: A blind seat is shut out
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/test/session-seats.test.ts](../../../../packages/sdk/test/session-seats.test.ts) - the host's cases"
  - "[code://packages/bot/test/bot-seats.test.ts](../../../../packages/bot/test/bot-seats.test.ts) - the plugin's cases"
---

## Objective

A session that speaks for a blind participant and a session that speaks for another participant do not see each other in the session tools.

## Files

- `UPDATE: packages/sdk/src/host/context.ts` and `packages/sdk/src/host.ts` - `seeingSeats`.
- `UPDATE: packages/sdk/src/types/plugin.ts`, `packages/sdk/src/plugins/plugins.ts` and `packages/sdk/src/host/automations.ts` - `seatReads`, of the plugin's own kind only.
- `UPDATE: packages/sdk/src/host/tooling.ts` - `seatShut`, asked by `mayOpen`.
- `UPDATE: packages/bot/src/record.ts`, `provider.ts`, `store.ts` and `plugin.ts` - `readsBots`, set at load, make, edit and remove.
- `CREATE: packages/sdk/test/session-seats.test.ts` and `packages/bot/test/bot-seats.test.ts`.
- `UPDATE: docs/plugins/BOTS.md` and `docs/plugins/PLUGINS.md`.

## Steps

1. Add `seeingSeats` to the host context, and `seatReads` to the plugin host.
2. Add `seatShut` to the tooling, and ask it in `mayOpen` before the owner's reach.
3. Add `readsBots` to the bot record, its schema and its store.
4. Set each bot that sees at load before the private sessions wake, and at each change.
5. Add the cases, and run the host's cases without the check to see them fail.
6. Run `packages/sdk` and `packages/bot` through vitest, and run `pnpm typecheck`.

## Validation

- The host's cases fail without `seatShut` and pass with it.
- `pnpm typecheck` passes, and the new cases pass.

## Resume

- Built on 2026-12-22.
- Three host cases failed without the check; all eight new cases pass with it.
