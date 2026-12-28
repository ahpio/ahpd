---
title: A notice names the connector and the owner
status: done
depends:
  - task-01-a-watcher-hears-the-hosts-items.md
layer: "sdk, push"
refs:
  - "[code://packages/sdk/src/host/approvals.ts](../../../../packages/sdk/src/host/approvals.ts) - `connectorLabel`, added to the `approval` event"
  - "[code://packages/push/src/plugin.ts](../../../../packages/push/src/plugin.ts) - the `approval` notice and `watchedBody`"
---

## Objective

Each approval notice names the connector as well as the tool.
A device that hears an item only as a watcher's reads whose item it is.

## Files

- `UPDATE: packages/sdk/src/types/events.ts` - `connectorLabel` on `ApprovalEvent`.
- `UPDATE: packages/sdk/src/host/approvals.ts` - the event carries the connector's account, else its title.
- `UPDATE: packages/push/src/plugin.ts` - the title with the connector, and the watcher's body.
- `UPDATE: packages/push/i18n/pt.json`, `packages/push/i18n/es.json` - the three new messages.
- `UPDATE: packages/push/README.md`, `docs/plugins/PLUGINS.md` - the words and the event field.

## Steps

1. Read the connector's ref by the item's id in `said`, for a sessionless item.
2. Put its account, else its title, on the item and its event as `connectorLabel`.
3. Title the notice `Approval: <tool> · <connector>`, from `connectorLabel`, else `connector`.
4. Give a device reached only as a watcher's the body that names the host or the plugin.

## Validation

- `packages/sdk/test/approvals.test.ts` holds the label: an account, a title, none, and the item on the list.
- `packages/push/test/plugin.test.ts` holds the connector in the title, the watcher's body in `pt`, and the owner's body once.
- `pnpm vitest run packages/push packages/sdk/test/approvals.test.ts`, `pnpm typecheck` and `pnpm i18n` pass.

## Resume

Done on 2026-12-28.
The event already named the connector's id, so the host adds only the label.
