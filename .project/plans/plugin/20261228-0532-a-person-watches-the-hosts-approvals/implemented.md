---
title: A person watches the host's approvals - implemented
date: 2026-12-28
refs:
  - "[code://packages/push/src/watch.ts](../../../../packages/push/src/watch.ts)"
  - "[code://packages/push/src/plugin.ts](../../../../packages/push/src/plugin.ts)"
---

A holder of `*:*` may turn watching on, and then hears each approval the host or a plugin owns on their own devices.

## What was built

- [`code://packages/push/src/watch.ts`](../../../../packages/push/src/watch.ts) - the switch, kept in `push-watch.json`, and `x-ahpd/push/settings`.
- [`code://packages/push/src/plugin.ts`](../../../../packages/push/src/plugin.ts) - `watcherDevices`, which the `approval` notice joins to the owner's devices.

## Verified

- `packages/push/test/plugin.test.ts`: eight watching cases.
- `packages/push/test/push-commands.test.ts`: the command's grants through a real host.
- `pnpm vitest run packages/push packages/sdk/test/approvals.test.ts` and `pnpm typecheck` pass.

## Departures from the plan

- none.
