---
title: ahpw has the watch switch
status: done
depends:
  - task-01-a-watcher-hears-the-hosts-items.md
layer: "ahpw"
refs:
  - "https://github.com/ahpio/ahpw/blob/main/src/shell/notify/push.ts - the push commands the switch joins"
  - "https://github.com/ahpio/ahpw/blob/main/src/shell/notify/index.ts - where the palette commands are registered"
---

## Objective

ahpw's palette offers a person who may watch a switch beside its push commands.
The switch reads and sets `x-ahpd/push/settings`.
The approvals list shows each item's connector label beside its tool.

## Files

- `UPDATE: ahpw src/shell/notify/push.ts` - read, keep and switch the settings.
- `UPDATE: ahpw src/shell/notify/index.ts` - the `notifications.watchApprovals` command.
- `UPDATE: ahpw src/i18n/en.json`, `pt.json`, `es.json` - its titles and toasts.
- `UPDATE: ahpw docs/use/INTERFACE.md`, `docs/use/PALETTE.md`, `CHANGELOG.md` - the switch.

## Steps

1. Read the settings when the host connects and when its offers change.
2. Show the command only while the host answers `mayWatch: true`.
3. Send `watch` with the other value, and keep the answer.
4. Show `connectorLabel` beside the tool on an item of the approvals list.

## Validation

- ahpw `src/shell/notify/push.test.ts` holds the read, the switch, a refusal and the reads on connect.
- ahpw `pnpm typecheck`, `pnpm test` and `pnpm build` pass.

## Resume

Done on 2026-12-28 on ahpw's `feat/watch-switch` branch.
