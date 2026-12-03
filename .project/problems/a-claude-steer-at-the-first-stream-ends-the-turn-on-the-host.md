---
title: A Claude steer during the first stream ends the turn on the host
status: open
date: 2026-12-02
severity: major
refs:
  - "[code://packages/agent-claude/test/fixtures/claude-cancelled-steer.jsonl](../../packages/agent-claude/test/fixtures/claude-cancelled-steer.jsonl) - the same `aborted_streaming` result, captured for a steer during a stop"
  - "[code://packages/agent-claude/test/agent-claude-late-steer.test.ts](../../packages/agent-claude/test/agent-claude-late-steer.test.ts) - the steering cases this result would join"
  - "[code://packages/agent-claude/src/session/stream.ts](../../packages/agent-claude/src/session/stream.ts) - where a `result` ends a turn"
  - file:///home/softov/.claude/projects/-github-ahpd/68c1bd91-051b-4325-9800-1ff484d04dda.jsonl - the reviewer's session, lines 11499 to 11569
---

## Symptom

On 2026-12-02 at 00:08 UTC, Softov sent two messages to a running Claude Code session through ahpw, two seconds apart.
The first message started a turn.
The second arrived as a steering message while the CLI streamed the turn's first answer.
ahpw then showed the turn as ended with an error: `[ede_diagnostic] result_type=user last_content_type=n/a stop_reason=null`.
The CLI went on working in the same run and answered both messages, until 00:09:39.
A host tool the agent called in that time, the question tool, was refused with "No turn is running to ask in".

To show it again, send a message to a running Claude session, then a second one while the first answer streams.

## Cause

Likely, not proven: the CLI aborts the stream to take in the steering message, and says so with a `result` of `subtype: error_during_execution`, `terminal_reason: aborted_streaming`.
The host reads that `result` as the end of the turn, in error, while the CLI keeps running the turn with the message folded in.
The [cancelled-steer fixture](../../packages/agent-claude/test/fixtures/claude-cancelled-steer.jsonl) holds the same result for a steering message sent during a stop.
The session ran on Softov's development daemon, whose working tree had uncommitted changes to `packages/agent-claude/src/session/stream.ts` and `query.ts`; whether they matter is not known.

## Impact

A person who adds to a Claude turn while it starts sees the turn fail, though the agent goes on.
The rest of that turn runs with no turn on the host, so a host tool that needs one, such as a question, is refused.

## Workaround

Wait for the first answer to start a tool call before steering, or send the second message as a new turn after the first ends.

## Fix

Candidates, none chosen:

1. Read an `aborted_streaming` result as no end of the turn while a steering message is with the CLI. The late-steer cases do the same for a steer the CLI folds in.
2. Capture the case first with the bundled CLI, as the late-steer fixtures were captured, so the fix is tested against the CLI's own stream.
