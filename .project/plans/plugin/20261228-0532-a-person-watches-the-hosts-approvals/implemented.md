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
- [`code://packages/push/src/plugin.ts`](../../../../packages/push/src/plugin.ts) - each notice's title names the connector, and `watchedBody` tells a watcher whose item it is.
- [`code://packages/sdk/src/host/approvals.ts`](../../../../packages/sdk/src/host/approvals.ts) - `connectorLabel`, the connector's account or title on the `approval` event.
- ahpw's palette command `notifications.watchApprovals`, on ahpw's `feat/watch-switch` branch.

## Verified

- `packages/push/test/plugin.test.ts`: eight watching cases.
- `packages/push/test/push-commands.test.ts`: the command's grants through a real host.
- `packages/push/test/plugin.test.ts`: the connector in the title, and the watcher's body.
- `packages/sdk/test/approvals.test.ts`: the label from an account, a title or none.
- `pnpm vitest run packages/push packages/sdk/test/approvals.test.ts`, `pnpm typecheck` and `pnpm i18n` pass.
- ahpw's `pnpm typecheck`, `pnpm test` and `pnpm build` pass.

## Departures from the plan

- none.
