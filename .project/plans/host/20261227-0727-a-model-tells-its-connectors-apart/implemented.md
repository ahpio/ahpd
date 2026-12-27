---
title: A model tells its connectors apart - implemented
date: 2026-12-27
refs:
  - git://39df960c8
  - "[code://packages/sdk/src/connectors/actions.ts](../../../../packages/sdk/src/connectors/actions.ts)"
---

A model with several connectors of one service reads which account each alias is, and which one is not ready.
A check names the account, each action tool lists its aliases, and `list_connectors` answers what the session binds.

## What was built

- [`code://packages/sdk/src/connectors/actions.ts`](../../../../packages/sdk/src/connectors/actions.ts) - `bindingLine`, the lines in each tool, and `listConnectorsTool`.
- [`code://packages/sdk/src/connectors/channel.ts`](../../../../packages/sdk/src/connectors/channel.ts) - the account on the row and the ref.
- [`code://packages/sdk/src/host/connectorswitches.ts`](../../../../packages/sdk/src/host/connectorswitches.ts) - the account in the switch entry.
- [`code://packages/whatsapp/src/adapter.ts`](../../../../packages/whatsapp/src/adapter.ts) - the check reads the number and names it.
- [`code://packages/instagram/src/plugin.ts`](../../../../packages/instagram/src/plugin.ts) - the check names the account as `@username`.

## Verified

- `connector-actions.test.ts`, `connectors-channel.test.ts`, `host-connector-switches.test.ts`, `whatsapp.test.ts` and `instagram.test.ts` pass.
- `pnpm build` and `pnpm typecheck` pass.
- The full `pnpm test`: 815 files and 12724 tests pass, 2 files and 71 tests skipped.
- Not yet: Softov's live check, *Three numbers* in [connector-switch-checks.md](../../../pending/connector-switch-checks.md).

## Departures from the plan

- `ToolSession` gained `uri`, so a tool's lines are read for the session's owner.
- Instagram's check names the account too, after `feat/instagram` reached main.
- The lines, `list_connectors` and the switches list only what a connector runs, as its adapter's `actions` says.
