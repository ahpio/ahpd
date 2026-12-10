---
title: A Claude steering message waits in the queue past the turn's tool calls
status: open
date: 2026-12-02
severity: major
refs:
  - "[code://packages/sdk/src/host/queuedrain.ts#L113-L152](../../packages/sdk/src/host/queuedrain.ts#L113-L152) - the host hands the chat's steering message to the backend, and hands it again when the backend declines it"
  - "[code://packages/agent-claude/src/session/turns.ts#L484-L501](../../packages/agent-claude/src/session/turns.ts#L484-L501) - the backend declines a steering message until the running turn's prompt is out"
  - "[code://packages/agent-claude/src/session/turns.ts#L78-L106](../../packages/agent-claude/src/session/turns.ts#L78-L106) - the message goes onto the CLI's input with `priority: 'now'`"
  - "[code://packages/agent-claude/src/session/query.ts#L372-L386](../../packages/agent-claude/src/session/query.ts#L372-L386) - the CLI's input stream yields the message and says the steering removed"
---

## Symptom

A steering message sent to a running Claude turn stays in the chat's queue.
The CLI does not take it in between the turn's tool calls.
The [agent backends spec](../specs/agent-backends.md) says the CLI folds it into the turn at the next tool call.

To show it again, send a steering message to a Claude session while its turn runs several tool calls.

## Cause

Unknown.
The message can stop at one of these points:

| Point | What would hold the message |
|---|---|
| The host's handoff | The backend declined the message, and no later action of the turn hands it again. |
| The backend's check | `prompt.turn` does not name the active turn, so the backend declines every handoff. |
| The CLI's input stream | The message never reaches the stream, so the host never hears it removed. |
| The CLI | The CLI holds a `priority: 'now'` message until the turn ends. |

It is not yet known whether it shows at `git://3f3f4f80a` without the working tree's changes to `packages/agent-claude`.

## Impact

A person cannot correct a Claude turn while it runs.
The message reaches the agent only after the work it was meant to change.

## Workaround

Stop the turn, and send the message as a new turn.

## Fix

None chosen.
First find the point that holds the message, from a session's log of the handoff and of the CLI's input.
