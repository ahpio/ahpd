---
title: A scheduled call runs as its owner
status: done
depends: []
layer: "sdk, push, docs"
refs:
  - "[code://packages/sdk/src/host/scheduledcalls.ts](../../../../packages/sdk/src/host/scheduledcalls.ts) - the module this task adds"
  - "[code://packages/sdk/test/scheduled-tool-call.test.ts](../../../../packages/sdk/test/scheduled-tool-call.test.ts) - the cases"
---

## Objective

An agent schedules a host tool call with `schedule_tool_call`, and the host runs it later as the agent's person, with no session.
The run reads the rules, waits for the owner's answer where they ask, settles on the outcome, and tells the owner.

## Files

- `CREATE: packages/sdk/src/automations/calls.ts` - `_meta.ahpd.call`, `callOf`, `callProblem`, the default wait and the most a wait may be.
- `CREATE: packages/sdk/src/host/scheduledcalls.ts` - the schedule, the list, the cancel, the rules at run time, the wait and the answer.
- `CREATE: packages/sdk/src/tools/scheduledcalls.ts` - `schedule_tool_call`, `list_scheduled_tool_calls` and `cancel_scheduled_tool_call`.
- `CREATE: packages/sdk/test/scheduled-tool-call.test.ts` - the cases in *Validation*.
- `UPDATE: packages/sdk/src/host/automations.ts` - `beginAutomation` hands a call's run over; `cancelRun` ends its wait.
- `UPDATE: packages/sdk/src/automations/automations.ts` - a start that answers an empty string records no session.
- `UPDATE: packages/sdk/src/host/actions.ts` - a write with a malformed `call` is refused.
- `UPDATE: packages/sdk/src/host/tooling.ts` - `caller.answered` skips the ask-every-time refusal; a session's tool context carries `scheduledCalls`.
- `UPDATE: packages/sdk/src/host/vscodemethods.ts` - `x-ahpd/answerScheduledCall`.
- `UPDATE: packages/sdk/src/host/gate.ts` - the answer asks `automation:run`.
- `UPDATE: packages/sdk/src/types/events.ts` - the `scheduled_call` event.
- `UPDATE: packages/sdk/src/types/host.ts` - `ToolCaller.answered` and `ToolCall.scheduledCalls`.
- `UPDATE: packages/sdk/src/tools/index.ts` - the three tools join `hostTools()`.
- `UPDATE: packages/push/src/plugin.ts` - the owner's devices hear `scheduled_call`.
- `UPDATE: packages/push/README.md` - *When a scheduled tool call is told*.
- `UPDATE: docs/sdk/AUTOMATIONS.md` - *A scheduled tool call*.
- `UPDATE: docs/sdk/TOOLS.md` - *Scheduled tool calls* and the grants.
- `UPDATE: docs/plugins/PLUGINS.md` - the `scheduled_call` event row.

## Steps

1. Read `_meta.ahpd.call` in `calls.ts`, and refuse a malformed one where a client writes an automation.
2. Hand a call's run from `beginAutomation` to `ScheduledCalls.begin`, which marks it running and answers no session.
3. Read the rules in `decide`: deny fails, ask and no rule ask, allow and Allow All run.
4. Wait for the owner's answer for `wait` seconds, and fail at once for `0`.
5. Call the tool through `sessionlessTools` as the owner, with `answered` set after an answer.
6. Settle the run and raise `scheduled_call` on each state.
7. Add the three agent tools, and keep a connector alias as its id at schedule time.
8. Tell the owner's devices in the push plugin.

## Validation

- Run `packages/sdk/test/scheduled-tool-call.test.ts`: it holds 13 cases, one for each rule, each answer and each refusal.
- Run `packages/push/test/plugin.test.ts`: its two new cases send the owner's devices an ask and an outcome.
- `pnpm typecheck`, `pnpm build` and the focused tests pass.

## Resume

Done 2026-12-26. The wait is in memory, so a restart fails a waiting run as interrupted; plan open point 3.
