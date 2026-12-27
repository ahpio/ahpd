---
title: Scheduled calls wait on the list
status: done
depends: [task-01-the-list-its-grant-and-its-commands.md]
layer: "sdk"
refs:
  - "[code://packages/sdk/src/host/scheduledcalls.ts](../../../../packages/sdk/src/host/scheduledcalls.ts) - the wait that moves onto the list"
---

## Objective

A scheduled call that asks is an item on the list, and its own map of waits is gone.

## Files

- `UPDATE: packages/sdk/src/host/scheduledcalls.ts` - wait through `approvals.wait`; Always writes the owner's rule.
- `UPDATE: packages/sdk/src/host/vscodemethods.ts` - `x-ahpd/answerScheduledCall` answers the run's item.
- `UPDATE: packages/sdk/src/host/pendingcheck.ts` - a check also rechecks the list's scheduled items.
- `UPDATE: packages/sdk/test/scheduled-tool-call.test.ts` - the item, the alias, Always.

## Steps

1. Replace the `waiting` map with one `approvals.wait` per asking run.
2. Answer `x-ahpd/answerScheduledCall` through the run's item, from its owner alone.
3. Offer Always where the owner keeps rules and no managed rule asked, and write `Mcp(host/<tool>)` to their allow rules.
4. Recheck every waiting scheduled item after a grant, and allow those the rules now allow.

## Validation

- `packages/sdk/test/scheduled-tool-call.test.ts` keeps its cases and adds two.
- The list holds the run's item.
- Always on one run lets a second waiting run go.
- `pnpm typecheck` and `pnpm build` pass.

## Resume

Done 2026-12-26.
A scheduled call of a destructive action now asks every time, as a session's call of it does, unless the operator names it `true`.
The plan did not say it; it is the rule `asksByEffect` already applies on the other paths.
