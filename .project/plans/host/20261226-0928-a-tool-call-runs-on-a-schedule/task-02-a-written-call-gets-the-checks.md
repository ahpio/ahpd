---
title: A call a client writes gets the checks of a schedule
status: done
depends:
  - task-01-a-scheduled-call-runs-as-its-owner.md
layer: "sdk, docs"
refs:
  - "[code://packages/sdk/src/host/actions.ts](../../../../packages/sdk/src/host/actions.ts) - `automation/createRequested` and `automation/updateRequested`, where a written call is checked"
  - "[code://packages/sdk/src/host/scheduledcalls.ts](../../../../packages/sdk/src/host/scheduledcalls.ts) - `sessionlessCaller`, shared by `schedule` and `written`"
  - "[code://packages/sdk/src/connectors/actions.ts](../../../../packages/sdk/src/connectors/actions.ts) - `sessionlessConnectorIds`, the connectors a call with no session may run an action on"
---

## Objective

A create or an update that adds or changes `_meta.ahpd.call` gets the checks `schedule_tool_call` gets, for the automation's owner.
A person who may write automations gets no call with no session without `mcp:call`, and cannot plant a call in an automation of someone else's.

## Files

- `UPDATE: packages/sdk/src/host/scheduledcalls.ts` - `sessionlessCaller` holds the shared checks; `written` checks a call a client writes.
- `UPDATE: packages/sdk/src/connectors/actions.ts` - `sessionlessConnectorIds`, shared by the sessionless action tools and `written`.
- `UPDATE: packages/sdk/src/host/actions.ts` - a write that adds or changes a call asks `mcp:call`, the owner on an update, and `written`.
- `UPDATE: packages/sdk/test/scheduled-tool-call.test.ts` - three cases for a written call.
- `UPDATE: docs/sdk/AUTOMATIONS.md` - *A scheduled tool call* lists the checks.
- `UPDATE: .project/specs/automations.md` - *A call a client writes gets the checks of a schedule*.

## Steps

1. Move the scheduling-tool refusal, the owner check and the sessionless check of `schedule` into `sessionlessCaller`.
2. Add `written`, which runs `sessionlessCaller` and refuses a connector action whose `connector` is not an id the owner reaches.
3. In `actions.ts`, run the checks when the call that a write makes differs from the call held.
4. Refuse the write when the writer lacks `mcp:call`, or when an update's writer is not the owner.

## Validation

- Run `packages/sdk/test/scheduled-tool-call.test.ts`: the three new cases cover each refusal and the writes that pass.
- `pnpm typecheck`, `pnpm build` and `pnpm test` pass.

## Resume

Done 2026-12-27, from a review of `feat/instagram`.
