---
title: A stopped ACP turn ends without the server's answer
created: 2026-11-28
refs:
  - git://6e9bf9a94 - main when the facts were checked
  - "[code://packages/agent-acp/src/session.ts#L325-L350](../../packages/agent-acp/src/session.ts#L325-L350) - `abort`, which sends `session/cancel` and leaves the end of the turn to the prompt's answer"
  - https://agentclientprotocol.com/protocol/prompt-turn - ACP's cancellation, where the agent answers the prompt with the `cancelled` stop reason
---

# A stopped ACP turn ends without the server's answer

A person who presses stop on an ACP turn gets a turn that has stopped.
Today the turn ends only when the server answers its prompt.
A server that never answers leaves a stopped turn open for ever, and the chat cannot take a new message.
The goal: a stop ends the turn within a bounded time, whatever the server does.

## What others do

- ACP says the agent stops its work and then answers the original `session/prompt` with the `cancelled` stop reason. The client waits for that answer.
- ahpd's Claude backend ends a stopped turn by closing its CLI, so it does not wait on the CLI's answer.

## What ahpd has today

- `abort` at `session.ts:338-349` answers the open permissions and questions, releases the client calls, and sends `session/cancel`.
- Its comment says "the prompt's own resolution is what ends the turn". Nothing ends the turn when the prompt never resolves.
- The record keeps the turn's start with no end, so a restart reads an open turn.

## Who writes

No open PR on ahpio/ahpd and no other session's worktree changes `packages/agent-acp/src/session.ts` at 6e9bf9a94.

## The change

- After a stop, agent-acp waits a grace time for the prompt's answer. When the answer comes, it ends the turn as today.
- When the grace runs out, agent-acp ends the turn as cancelled itself, and writes the end to the record.
- An answer that comes after that end is dropped, because its turn is over.
- The grace is an agent-acp option, 10 s by default. (defaulted: long enough for a server that stops its tools first, short enough that a person sees the stop.)

## Not in this brief

- A server that goes quiet in a turn nobody stopped: [an-acp-turn-ends-when-its-server-goes-quiet.md](an-acp-turn-ends-when-its-server-goes-quiet.md).
