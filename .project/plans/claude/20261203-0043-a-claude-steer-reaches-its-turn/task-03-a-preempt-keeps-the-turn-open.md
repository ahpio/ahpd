---
title: A preempt keeps the turn open
status: todo
depends: [task-01-the-steer-is-captured-on-2-1-325.md]
layer: "agent-claude"
refs:
  - "[code://packages/agent-claude/src/session/query.ts#L1466-L1530](../../../../packages/agent-claude/src/session/query.ts#L1466-L1530) - where a `result` ends or fails the turn"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/claude/claudeSdkPipeline.ts#L729-L746 - the turn closes only when the queue is drained
---

## Objective

A `result` that names the running turn's prompt keeps the turn open while a steer of that turn waits. Its error is still raised, as VS Code does.

## Files

- `UPDATE: packages/agent-claude/src/session/query.ts:1466-1530` - a result during a steering preempt ends nothing.
- `UPDATE: packages/agent-claude/test/agent-claude-late-steer.test.ts` - the case from the task 01 capture at the first text delta.
- `UPDATE: .project/specs/agent-backends.md` - the steering section says a preempt keeps the turn open.

## Steps

1. Read the task 01 capture at the first text delta.
2. Keep the turn open when a result names its prompt while a yielded steer of that turn waits.
3. Raise the result's error as a chat error part, as VS Code's mapper does.
4. End the turn at the result that names the steer.
5. Correct the steering section of the spec.

## Validation

- The case from the capture: the turn stays open past the abort, and ends at the steer's result.
- The case raises the abort's error in the turn, as VS Code shows it.
- The late-steer cases on 2.1.301 still pass.

## Resume

