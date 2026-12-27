---
title: One list of what waits for a person - implemented
date: 2026-12-26
refs:
  - "[code://packages/sdk/src/host/approvals.ts](../../../../packages/sdk/src/host/approvals.ts) - the list, its waits, its visibility and its commands"
  - "[code://packages/sdk/src/host/scheduledcalls.ts](../../../../packages/sdk/src/host/scheduledcalls.ts) - a scheduled call waits on the list"
  - "[code://packages/sdk/src/host/tooling.ts](../../../../packages/sdk/src/host/tooling.ts) - `askOwner`, a plugin's call that asks"
  - "[code://packages/flow/src/engine.ts](../../../../packages/flow/src/engine.ts) - `callWithDeadline`, a timeout that leaves the wait out"
  - "[code://packages/push/src/plugin.ts](../../../../packages/push/src/plugin.ts) - one notice per sessionless item"
---

## What exists now

- `createApprovals` keeps one list of waiting items in memory, served by `x-ahpd/approvals/list` and `x-ahpd/approvals/answer` and said with `x-ahpd/approvals/changed` and the `approval` event.
- A session's `toolConfirmation` and `chatInput` entries are items under their own ids.
- An answer to a session's item from the list is the chat's own action, sent as the person who answers.
- A scheduled call's ask and a plugin's call's ask wait on the list with the call's `wait`; `x-ahpd/answerScheduledCall` answers the run's item.
- `approval:answer` is a grant of the new `approval` subject, held by `member` and `guest`.
- `sessionlessActionAsks` is `ask`, `run` or `refuse`, `ask` by default, and applies to `via: 'plugin'` alone.
- A flow's `tool` node takes `wait`, and its timeout stops while the call waits.
- Push tells a sessionless item once, and a session's item through its session's status alone.

## What was verified

- `packages/sdk/test/approvals.test.ts`: 7 cases, the double-asking cases among them.
- `packages/sdk/test/scheduled-tool-call.test.ts`: 16 cases, 3 new.
- `packages/sdk/test/action-effects.test.ts`: 16 cases, 6 new or changed.
- `packages/flow/test/flow.test.ts` and `packages/push/test/plugin.test.ts`: the new cases pass with the rest.
- `pnpm typecheck` and `pnpm build` pass, and the full `pnpm test` passes: 819 files, 12772 cases.

## Where it departed from the plan

- A scheduled call of a destructive action now asks every time, as the other paths do.
- Under `ask`, a plugin's call of a host tool that `eligibleForAutoApproval` names asks, where it was refused before.
