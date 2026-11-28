---
title: An ACP agent shows the work it starts itself
created: 2026-11-28
refs:
  - git://6e9bf9a94 - main when the facts were checked
  - "[code://packages/agent-acp/src/session/handlers.ts#L353-L374](../../packages/agent-acp/src/session/handlers.ts#L353-L374) - `heard`, which drops an update that arrives outside every turn"
  - "[code://packages/agent-claude/src/session/parts.ts#L297-L330](../../packages/agent-claude/src/session/parts.ts#L297-L330) - `openTurn`, where agent-claude opens a turn nobody opened, as the agent's own"
  - npm://@microsoft/agent-host-protocol@1.1.0 - `MessageKind.Agent`, a message the agent produced itself, and `MessageKind.SystemNotification`
  - npm://@agentclientprotocol/sdk@1.8.0 - the v2 draft's `state_update`, with `running` and `idle`
---

# An ACP agent shows the work it starts itself

A person sees the work an ACP agent does on its own, such as a run its schedule or a notification started.
Today ahpd drops every update that arrives outside a turn, and logs nothing, so the agent looks idle while it works.
The goal: such updates open a turn of the agent's own, and the turn ends when the agent goes quiet.

## What others do

- AHP 1.1.0 names who produced a message: `agent` is the agent itself, and `systemNotification` is the system.
- ahpd's Claude backend opens a turn nobody opened as the agent's own, with origin `agent`, or `systemNotification` when a task's end left a notice (`parts.ts:297-330`).
- ACP v1 has no message that starts or ends such work. The v2 draft has `state_update`, whose `running` starts foreground work and whose `idle` ends it.

## What ahpd has today

- `heard` at `handlers.ts:374` returns when no turn runs: `if (current === undefined || ctx.mapping !== current) return;`.
- A server's own work therefore reaches no client and no log.

## Who writes

No open PR on ahpio/ahpd and no other session's worktree changes `packages/agent-acp/src/session/handlers.ts` at 6e9bf9a94.

## The change

- An update that arrives outside every turn, while no load replays, opens a turn with origin `agent` and goes into it. (Softov, 2026-11-28, chose "Quiet ends it")
- The turn ends after a quiet time with no update, or when the next prompt starts.
- The quiet time is an agent-acp option with a default. (defaulted: 30 s, the same order as a pause between two tool calls.)
- A server that sends ACP v2's `state_update` ends the turn at `idle`, with no wait.
