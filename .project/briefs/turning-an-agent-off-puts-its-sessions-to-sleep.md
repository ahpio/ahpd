---
title: Turning an agent off puts its sessions to sleep
created: 2026-11-28
refs:
  - git://6e9bf9a94 - main when the facts were checked
  - "[code://packages/sdk/src/agents/channel.ts#L45-L47](../../packages/sdk/src/agents/channel.ts#L45-L47) - `x-ahpd/agents/disable`, which keeps the record's sessions"
  - "[code://packages/sdk/src/host/sleep.ts#L196-L208](../../packages/sdk/src/host/sleep.ts#L196-L208) - `sleep`, a stop that a session's next message wakes from"
  - "[code://.project/plans/plugin/20261111-0032-an-agent-or-connector-turns-off/plan.md](../../.project/plans/plugin/20261111-0032-an-agent-or-connector-turns-off/plan.md) - the built plan, where disabling keeps a backend until its last session ends"
---

# Turning an agent off puts its sessions to sleep

A person who turns an agent off chooses what its working sessions do: sleep now, or finish what they are doing.
Today a session that runs on the agent goes on until its work ends, and it spends against a record nobody serves.
The goal: a host setting chooses between the two, and its default puts the sessions to sleep. (Softov, 2026-11-28, chose "Sleep by default")

## What ahpd has today

- `x-ahpd/agents/disable` writes `mode: disabled`. The record is not opened again, and its sessions are kept (`channel.ts:45-47`).
- The built plan's answer: "Disabling an agent with running sessions keeps its backend until the last one ends". A running turn finishes, and the session then takes no new message.
- `sleep` stops a session without removing it: the row, its chats and the backend's id stay, and a wake resumes the conversation (`sleep.ts:196-208`).

## Who writes

No open PR on ahpio/ahpd and no other session's worktree changes `channel.ts` or `sleep.ts` at 6e9bf9a94.

## The change

- A root config key chooses what a disable does to the agent's sessions: `sleep` or `finish`. Its default is `sleep`.
- `sleep` stops each session of the agent now, as `sleep` does, and never removes one. A running turn is stopped.
- `finish` keeps today's behaviour: a running turn finishes, and the session then takes no new message.
- Either way, a session resumes its conversation when the agent is on again.
- The release notes say that the default changed, and how to keep `finish`.
