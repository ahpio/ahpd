---
title: A row whose agent is gone can be disposed
created: 2026-12-01
refs:
  - git://da2af9b01 - the commit of ahpd the facts were checked at
  - git://0a4e5e621 - beorn's fork disposes a row whose agent is not loaded, as `disposed-orphan`, with no backend delete
  - git://2bd750451 - beorn's fork marks the orphan's conversation id as unlisted too, so a later listing does not bring it back
  - git://7e3d57f33 - beorn's fork answers a subscribe to an unlisted id from its mark, before any backend is asked
  - git://2dae899b5 - beorn's fork adds `preserveProviderSession` to `disposeSession`, and an `unlisted.json` mark beside the rows
  - "[code://packages/sdk/src/host/lifecycle.ts#L809-L823](../../packages/sdk/src/host/lifecycle.ts#L809-L823) - `removeSession`: a damaged row is forgotten, and a row with no live session and no owner is `No agent for session`"
  - "[code://packages/sdk/src/host/catalogue.ts#L1595-L1605](../../packages/sdk/src/host/catalogue.ts#L1595-L1605) - a row listed as waiting for its agent is registered with no owner"
  - "[code://packages/sdk/src/host/catalogue.ts#L2031-L2048](../../packages/sdk/src/host/catalogue.ts#L2031-L2048) - `unavailableProvider`: the record is left as it was, so the session comes back once its agent loads"
  - "[code://packages/sdk/src/host/snapshots.ts#L663-L670](../../packages/sdk/src/host/snapshots.ts#L663-L670) - a subscribe to a session whose agent is not served is `No agent for session`"
  - "[code://packages/sdk/src/host/history.ts#L419-L422](../../packages/sdk/src/host/history.ts#L419-L422) - `loadUnlisted` reads back only an id the store keeps"
  - https://github.com/ahpio/ahpd/issues/287 - beorn's report of `No agent for session` after a restart, and the thread on it
  - https://github.com/microsoft/agent-host-protocol/blob/v1.1.0/docs/specification/session-channel.md#L146 - `disposeSession` disposes the session and its backend resources
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L11986-L11989 - VS Code refuses to dispose a session whose recorded provider is not registered
---

# A row whose agent is gone can be disposed

A session row whose agent the host no longer serves cannot be removed today.
`disposeSession` answers `No agent for session` and changes nothing, so the row stays in every list.
The goal is that a person can remove such a row, when a setting allows it.
A row removed this way stays gone, without a call to any backend.

## What others do

- AHP's `disposeSession` disposes the session and its backend resources.
  AHP has no call that drops a row and keeps the backend's conversation.
- VS Code refuses to dispose a session whose recorded provider is not registered: "No agent provider registered for".
- beorn's fork disposes a row whose agent is not loaded (`git://0a4e5e621`).
  It forgets the row and its chats, writes an unlisted mark, and broadcasts `root/sessionRemoved`.
  It calls no backend delete, because no loaded agent owns the conversation.
  It answers `{ kind: 'disposed-orphan', provider, providerSessionId, directory?, chatsRemoved }`.
- The mark holds the host's id and the conversation's own id (`git://2bd750451`).
  A backend that lists the conversation later does not bring the row back.
- A subscribe to a marked id is answered from the mark at once, before any backend listing (`git://7e3d57f33`).
- beorn's `disposeSession` takes `preserveProviderSession: true`, which drops the row and calls no backend delete (`git://2dae899b5`).
  The mark is kept in `unlisted.json` beside the rows, and a session made again on that id clears it.
  These are fields that AHP's `disposeSession` does not have.

## What ahpd has today

- `removeSession` forgets a damaged row, whose file cannot be read, with no agent to ask ([`code://packages/sdk/src/host/lifecycle.ts`](../../packages/sdk/src/host/lifecycle.ts#L809-L823)).
- A row with no live session and no owner is refused with `No agent for session`.
  A row listed as waiting for its agent has no owner ([`code://packages/sdk/src/host/catalogue.ts`](../../packages/sdk/src/host/catalogue.ts#L1595-L1605)), so it cannot be disposed.
- ahpd keeps a row whose agent is not served, and its record, so the session comes back once its agent loads ([`code://packages/sdk/src/host/catalogue.ts`](../../packages/sdk/src/host/catalogue.ts#L2031-L2048)).
  A subscribe to it is `No agent for session` ([`code://packages/sdk/src/host/snapshots.ts`](../../packages/sdk/src/host/snapshots.ts#L663-L670)).
- ahpd has no unlisted mark.
  `loadUnlisted` reads back only an id the store keeps ([`code://packages/sdk/src/host/history.ts`](../../packages/sdk/src/host/history.ts#L419-L422)), so a forgotten row stays gone until a backend lists its conversation again.
- On #287, beorn first reported that a kept session was not served after a restart.
  He corrected it on 2026-11-11: the agent is found, and only a subscribe after a restart failed.
  On 2026-12-01 Softov answered that a plugin reattaches a saved session through `sessionOpens` and `connect()`.
  The issue is still open, and the orphan row is not part of it.

## Who writes

- beorn's fork carries the four commits, in `lifecycle.ts`, `history.ts` and the session store.
- No open PR and no other worktree changes `lifecycle.ts`, `catalogue.ts`, `history.ts` or the store.
- The planned `host/20261129-0131-a-plugin-session-is-reserved-before-it-starts` changes the session store, rebuilt on #473.

## The change

- A setting allows `disposeSession` on a row whose agent is not loaded (Softov, 2026-12-01).
- The setting is off by default, and the host keeps refusing such a dispose, as VS Code does (Softov, 2026-12-01).
- When the setting is on, the row goes as an orphan, and no backend is asked to delete the conversation (Softov, 2026-12-01).
  The host forgets the row and its chats, and broadcasts `root/sessionRemoved`.
- The owner check that every dispose has holds for such a row too.
- The store keeps a mark for a row disposed this way, under the host's id and the conversation's own id.
  A listing does not bring a marked id back, and a subscribe to it is refused before any backend is asked.
- A session made again on a marked id clears the mark.
- Unlist is not part of this brief: a way to drop a row and keep the agent's conversation, as beorn's `preserveProviderSession` does (Softov, 2026-12-01).
  It waits as a later idea.

## Open points

- Whether a row whose agent is not served always knows its conversation's own id, the `backendId` of its chats.
