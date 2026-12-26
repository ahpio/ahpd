---
title: A tool call runs on a schedule - implemented
---

## What exists now

- An automation whose definition holds `_meta.ahpd.call` is a scheduled tool call, kept and fired by the automation store with its one-time or cron trigger.
- A run of it makes no session. The host reads the owner's and the host's rules, and runs, asks or fails as [the plan's *Answers*](plan.md#answers) say.
- An ask notes `ahpd.call` as `asking` with `until` on the run, raises `scheduled_call`, and waits `wait` seconds for `x-ahpd/answerScheduledCall`.
- The push plugin tells the owner's devices of an ask and of each outcome, by the tool's name alone.
- `schedule_tool_call`, `list_scheduled_tool_calls` and `cancel_scheduled_tool_call` are in `hostTools()`.

## What was verified

- `pnpm test packages/sdk/test/scheduled-tool-call.test.ts`: 13 cases pass.
- `pnpm test packages/push/test/plugin.test.ts`: the two new cases pass with the rest.
- `pnpm typecheck` and `pnpm build` pass.

## Where it departed from the plan

- The audit of each run is left to lane A's audit port, which reads the path a run takes. Nothing here writes an audit record.
