---
title: An agent turned off stays off - implemented
date: 2026-11-30
refs:
  - git://851cec97d
  - "[code://packages/sdk/src/host/sleep.ts](../../../../packages/sdk/src/host/sleep.ts)"
  - "[code://packages/sdk/src/host/queuedrain.ts](../../../../packages/sdk/src/host/queuedrain.ts)"
  - "[code://packages/sdk/test/session-sleep.test.ts](../../../../packages/sdk/test/session-sleep.test.ts)"
---

Turning an agent off now stops every session on it. Under `finish`, a person's message during the last turn keeps nothing awake. The session sleeps when the turn ends. A queued message stays pending until the agent is on again and the session wakes. A chat that cannot be resumed now sleeps for its agent turned off. A chat of a session inside a machine is one. Such a chat also sleeps for an archive when it has no turns.

## What was built

- [`code://packages/sdk/src/host/sleep.ts`](../../../../packages/sdk/src/host/sleep.ts) - `stirred` and `wake` no longer drop a sleep deferred for an agent turned off, so `cancelSleepAfterTurn` from `agentTurnedOn` is the only cancel. `stirred` lost its unused `origin` parameter. `awake` skips the `resumable` refusal for `agentOff`, and for `archive` where the chat has no turns.
- [`code://packages/sdk/src/host/queuedrain.ts`](../../../../packages/sdk/src/host/queuedrain.ts) - `tryConsume` starts nothing on a chat whose provider `agentRefusal` refuses, turned off or paused.
- [`code://packages/sdk/src/host.ts`](../../../../packages/sdk/src/host.ts) - the call to `stirred` without `origin`.
- [`code://packages/sdk/src/types/host.ts`](../../../../packages/sdk/src/types/host.ts) - the docs of `agentOffSessions` and `agentTurnedOff`.
- [`code://packages/server/src/config.ts`](../../../../packages/server/src/config.ts) and [`code://packages/server/src/commands/options.ts`](../../../../packages/server/src/commands/options.ts) - the `agentOffSessions` comment and schema description.
- [`code://docs/sdk/HOST.md`](../../../../docs/sdk/HOST.md), [`code://docs/server/CONFIGURE.md`](../../../../docs/server/CONFIGURE.md), [`code://docs/plugins/PLUGINS.md`](../../../../docs/plugins/PLUGINS.md) and [`code://docs/updates/v0_16.md`](../../../../docs/updates/v0_16.md) - a queued message waits until the agent is on.
- [`code://packages/sdk/test/session-sleep.test.ts`](../../../../packages/sdk/test/session-sleep.test.ts) - six cases, below.

## Verified

- `packages/sdk/test/session-sleep.test.ts`: 38 tests pass. The new cases are below.
  - Under `finish`, a person's message during the last turn keeps nothing awake. This case replaces the case that said the opposite.
  - Under `finish`, a message queued during the last turn is pending after the sleep. It runs after `agentTurnedOn` and a wake.
  - A chat with `resumable: false` stays awake past its quiet, and sleeps for `agentOff`, under `sleep` and under `finish`.
  - An archived chat with no turns and `resumable: false` sleeps. One with turns stays awake.
  - The task 01 cases and three of the task 02 cases fail on the code before this plan.
- The whole sdk suite through the queue (`packages/sdk`): 302 files, 5516 passed, 6 skipped.
- `packages/server/test/server-root-config.test.ts` and `packages/server/test/config-check.test.ts`: 133 passed.
- `pnpm typecheck` passed. The repo has no `lint` script.

## Departures from the plan

- Task 01 - `wake` also dropped a deferred sleep. It no longer does, so that `agentTurnedOn` is the only cancel, as step 1 says.
- Task 01 - a wake does not drain the queue by itself. The action that wakes the session drains it. A queued message or a reorder drains the head at once. A person's new turn runs first, and the queue runs after it. A drain at the wake itself would start a turn under the turn a waker is about to apply.
- Task 01 - the drain skip uses `agentRefusal`, as step 2 says, so a paused agent's queue waits too. Before, the drain started the head and the turn ended at once with `<id> is paused.`. Nothing drains it when the agent is unpaused; the next action on the chat does.
- Task 01 - the schema description in `options.ts` and the docs in `PLUGINS.md` and `v0_16.md` also described `finish`, and were corrected with the other two.

## Left for later

- None.
