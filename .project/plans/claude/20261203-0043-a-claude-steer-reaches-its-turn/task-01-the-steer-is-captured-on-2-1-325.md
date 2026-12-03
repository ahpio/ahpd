---
title: The steer is captured on CLI 2.1.325
status: todo
depends: []
layer: "agent-claude tests"
refs:
  - "[code://packages/agent-claude/test/agent-claude-late-steer.test.ts](../../../../packages/agent-claude/test/agent-claude-late-steer.test.ts) - how the 2.1.301 captures were made and trimmed"
---

## Objective

Two captures of the bundled CLI 2.1.325 on `haiku` show what a steer does. One is at the first text delta, and one at a tool call.

## Files

- `CREATE: packages/agent-claude/test/fixtures/claude-steer-first-delta-2-1-325.jsonl` - a steer sent at the first text delta of a turn with no tool call.
- `CREATE: packages/agent-claude/test/fixtures/claude-steer-tool-call-2-1-325.jsonl` - a steer sent at the tool call of a turn running `sleep 4`.

## Steps

1. Run the bundled CLI through the SDK this package depends on, model `haiku`, with `includePartialMessages`.
2. Send a steer with `priority: 'now'` at the first text delta of a turn with no tool call.
3. Send a steer with `priority: 'now'` at the tool call of a turn running `sleep 4`.
4. Keep every frame each run sends, with its `user_message_uuids` and its `result`.
5. Trim the captures as the header of `agent-claude-late-steer.test.ts` says.

## Validation

- Each capture holds the turn's frames, each `result`, and the frames that answer the steer.
- The task's *Resume* says whether 2.1.325 aborts the stream at each point, and which prompts each `result` names.

## Resume

