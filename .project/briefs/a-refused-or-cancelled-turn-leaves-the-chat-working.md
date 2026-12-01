---
title: A refused or cancelled turn leaves the chat working
created: 2026-12-01
refs:
  - git://da2af9b01 - the commit of ahpd the facts were checked at
  - "git://8d1835282 - beorn's fork ends a refused start with `chat/error`, `errorType: rejected`, and raises the turn's end"
  - "git://e64a61a0f - beorn's later version for #558, which broadcasts the `chat/error` and raises no turn end"
  - git://0b23f7638 - beorn's fork drains the queue after a cancel, and agent-acp stamps a non-protocol `reason` on `chat/turnCancelled`
  - "git://51feab04a - beorn's fork drains only on `reason: 'cancelled'`, so an unknown cancel starts nothing"
  - "[code://packages/sdk/src/host.ts#L1345-L1358](../../packages/sdk/src/host.ts#L1345-L1358) - `refuse`: the refused action goes to every subscriber with `rejectionReason`, and nothing more"
  - "[code://packages/sdk/src/host.ts#L875-L877](../../packages/sdk/src/host.ts#L875-L877) - a refused action is sent to every client of the channel, and no state takes it"
  - "[code://packages/sdk/src/host.ts#L1112-L1114](../../packages/sdk/src/host.ts#L1112-L1114) - `cancelledTurns` records every `chat/turnCancelled` on a chat, a client's or a backend's"
  - "[code://packages/sdk/src/host.ts#L1205-L1206](../../packages/sdk/src/host.ts#L1205-L1206) - the turn's end goes to the queue drain as `ctx.turnEnded(channel, action)`, without its origin"
  - "[code://packages/sdk/src/host/queuedrain.ts#L289-L309](../../packages/sdk/src/host/queuedrain.ts#L289-L309) - `turnEnded`: a cancel takes steering out and starts nothing; only `chat/turnComplete` starts the head"
  - "[code://packages/sdk/src/host/chatactions.ts#L1009-L1020](../../packages/sdk/src/host/chatactions.ts#L1009-L1020) - `stopped`: a client's stop is said with the client's own origin, before the backend is told"
  - "[code://packages/sdk/src/host/sleep.ts#L262-L270](../../packages/sdk/src/host/sleep.ts#L262-L270) - `stopTurn`: the host's own stop for an agent turned off, with no origin"
  - "[code://packages/agent-acp/src/session/turn.ts#L388-L390](../../packages/agent-acp/src/session/turn.ts#L388-L390) - agent-acp ends a cancelled turn with `chat/turnCancelled`, whether or not a person asked"
  - "[code://docs/sdk/AHP.md#L444-L451](../../docs/sdk/AHP.md#L444-L451) - the docs say a refusal is what tells a client to put its own state back"
  - "[code://docs/sdk/CHATS.md#L49](../../docs/sdk/CHATS.md#L49) - the docs say a stopped turn starts nothing behind it"
  - https://github.com/ahpio/ahpd/issues/558 - beorn's report of a refused start with no `chat/error`, and Softov's answer of 2026-12-01
  - https://github.com/microsoft/agent-host-protocol/blob/v1.1.0/docs/guide/reconciliation.md#L29-L30 - a rejected action is removed from pending, and its optimistic effect reverted
  - https://github.com/microsoft/agent-host-protocol/blob/v1.1.0/types/channels-chat/actions.ts#L459-L480 - `ChatTurnCancelledAction` has `turnId`, `duration` and `_meta`, and no reason
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/state/agentSubscription.ts#L386-L404 - VS Code's client rolls back its own rejected action and applies no rejected action of another client
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostStateManager.ts#L2851-L2869 - VS Code's host emits a rejection without running the reducer, and nothing else
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/chatContributions/queueDrain/queueDrainContribution.ts#L64-L87 - VS Code's drain starts the head only after a success or a local command
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentSideEffects.ts#L1169-L1174 - VS Code ends an agent's own cancel as `cancelled`, the same kind as a client's stop
---

# A refused or cancelled turn leaves the chat working

A chat must not stay stuck after a turn that did not run to its end.
beorn's fork found two cases.
A refused `chat/turnStarted` leaves a turn that a client draws as running.
A turn that the backend cancels on its own leaves the queued messages waiting, and nothing starts them.
The goal is that a refused start ends in every client.
A setting lets a cancel nobody asked for start the next queued message.
A person's stop still starts nothing.

## What others do

- AHP's reconciliation guide says a client removes a rejected action from its pending actions and reverts its effect.
- VS Code's host emits a rejection without the reducer and sends nothing else for it.
- VS Code's client rolls back its own rejected action, and applies no rejected action of another client.
- VS Code's queue drain starts the head of the queue only after a turn that ends in success or a local command.
- VS Code ends an agent's own cancel and a client's stop with the same reason, `cancelled`, so neither starts the queue.
  beorn's claim that VS Code has no cancel branch is correct.
- beorn's fork first ended a refused start with a `chat/error` of `errorType: rejected` (`git://8d1835282`).
  His later version for #558 broadcasts that error and raises no turn end (`git://e64a61a0f`).
- beorn's fork drains the queue after a cancel only when `chat/turnCancelled` carries `reason: 'cancelled'` (`git://0b23f7638`, `git://51feab04a`).
  agent-acp sets that field, and `interrupted` for a person's stop.
  AHP 1.1.0's `ChatTurnCancelledAction` has no such field.

## What ahpd has today

- `refuse` sends the refused action to every subscriber with `rejectionReason`, and tells the sender ([`code://packages/sdk/src/host.ts`](../../packages/sdk/src/host.ts#L1345-L1358)).
  No state takes a refused action ([`code://packages/sdk/src/host.ts`](../../packages/sdk/src/host.ts#L875-L877)).
- The docs say a refusal is what tells a client to put its own state back ([`code://docs/sdk/AHP.md`](../../docs/sdk/AHP.md#L444-L451)).
- On #558, Softov answered on 2026-12-01 that the rejected start is the end of that turn, and that the host sends no `chat/error` for it.
  His reason: the `chat/error` goes through `emit` with no refusal, so the host's chat state reduces it.
  Its `turnId` is the one the refused client chose.
  A subscriber without `chat:send` could send a start with the running turn's id.
  The error would then end that running turn in the host and in every client.
  beorn answered that his client now rolls back the start.
- A person's stop is said with the client's origin, before the backend is told ([`code://packages/sdk/src/host/chatactions.ts`](../../packages/sdk/src/host/chatactions.ts#L1009-L1020)).
- A backend's own cancel has no origin: agent-acp ends a cancelled turn with `chat/turnCancelled` whether or not a person asked ([`code://packages/agent-acp/src/session/turn.ts`](../../packages/agent-acp/src/session/turn.ts#L388-L390)).
- The host's own stop for an agent turned off has no origin either ([`code://packages/sdk/src/host/sleep.ts`](../../packages/sdk/src/host/sleep.ts#L262-L270)).
  The drain starts nothing while the agent is off.
- `cancelledTurns` records every cancel on a chat, from a client or a backend, so it cannot tell them apart ([`code://packages/sdk/src/host.ts`](../../packages/sdk/src/host.ts#L1112-L1114)).
  The action's origin can: the host has it where it hands the end to the drain, and does not pass it ([`code://packages/sdk/src/host.ts`](../../packages/sdk/src/host.ts#L1205-L1206)).
- The drain takes pending steering out after any cancel and starts nothing. Only `chat/turnComplete` starts the head ([`code://packages/sdk/src/host/queuedrain.ts`](../../packages/sdk/src/host/queuedrain.ts#L289-L309)).
  A queued message behind a backend's cancel waits until a client queues, takes back or reorders a message.
- The built plan `host/20261103-0513-the-queue-drains-as-vs-code-drains-it` made a stopped turn start nothing, after VS Code, and the docs say so ([`code://docs/sdk/CHATS.md`](../../docs/sdk/CHATS.md#L49)).
  That plan did not separate a person's stop from a backend's own cancel.

## Who writes

- beorn's fork carries `git://8d1835282` and `git://e64a61a0f` for the refusal, and `git://0b23f7638` and `git://51feab04a` for the drain.
  His agent-acp sends a `reason` field that ahpd's host does not read.
  The change reads no wire field, so his field does no harm here.
- No open PR and no other worktree changes `host.ts`, `queuedrain.ts` or `chatactions.ts`.
  The local branch `acp/20261128-2009-an-acp-agent-shows-its-own-work` changes `host.ts`, and is PR #516, merged.

## The change

- A refused `chat/turnStarted` gets no `chat/error`.
  The refusal is its end, as AHP's reconciliation says and Softov answered on #558.
- The queue drain is told the origin of the action that ended the turn.
- A `chat/turnCancelled` with a client's origin is a person's stop: it takes the steering out and starts nothing, as today.
- A `chat/turnCancelled` with no origin is a backend's own cancel, which nobody asked for.
  The client's origin on a stop is what tells the two apart.
- A backend's own cancel drains the queue only when a setting is on (Softov, 2026-12-01).
  When the setting is on, it takes the steering out and starts the head of the queue, as a completion does.
  The checks that hold the queue stay: an agent turned off or paused, and a resumable failure.
- The setting is off by default, as VS Code, which drains nothing after any cancel (Softov, 2026-12-01).
- No wire field is added to `chat/turnCancelled`.
- `CHATS.md` says which cancel starts the queue, and under which setting.

## Open points

- Whether every path that ends a turn for a person's stop keeps the client's origin.
  `stopped` does; a stop through the bot plugin's `seams.send` and a stop that a session tool sends were not traced.
