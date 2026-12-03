---
title: A steer reaches the running turn
status: todo
depends: [task-01-the-steer-is-captured-on-2-1-325.md]
layer: "agent-claude, sdk host"
refs:
  - "[code://packages/sdk/src/host/queuedrain.ts#L193-L290](../../../../packages/sdk/src/host/queuedrain.ts#L193-L290) - the handoff"
  - "[code://packages/agent-claude/src/session/turns.ts#L484-L501](../../../../packages/agent-claude/src/session/turns.ts#L484-L501) - the decline"
---

## Objective

A steer sent while a Claude turn runs tool calls goes to the CLI at once and is folded into that turn, as in 0.15.

## Files

- `UPDATE: packages/agent-claude/test/agent-claude-late-steer.test.ts` - a case that steers a running turn through the host's handoff, from the task 01 capture.
- `UPDATE: packages/sdk/src/host/queuedrain.ts` - only if the bisect names a change here.
- `UPDATE: packages/agent-claude/src/session/turns.ts` - only if the bisect names a change here.

## Steps

1. Write a case that sends a steer at the tool call of a running turn, through the host.
2. Check that the case fails on `origin/main`: the steer stays pending until the turn ends.
3. Run the case at `v0.15.0` with `git bisect`, and find the first commit where it fails.
4. Stop and ask Softov if that commit is not in `agent-claude` or the host's queue.
5. Undo the cause in that change, and keep what the change was for.
6. Run the late-steer cases and the queue cases again.

## Validation

- The new case passes, and fails with the cause put back.
- `node tools/test-run.mjs packages/agent-claude` passes.
- `node tools/test-run.mjs packages/sdk/test/queue-drain.test.ts` passes, where that file exists.

## Resume

