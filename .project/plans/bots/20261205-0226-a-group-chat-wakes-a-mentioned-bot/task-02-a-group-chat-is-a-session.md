---
title: A group chat is a session the host serves
status: todo
depends:
  - task-01-a-session-keeps-its-members.md
layer: "packages/sdk"
refs:
  - "[code://packages/sdk/src/types/agent.ts#L1054-L1066](../../../../packages/sdk/src/types/agent.ts#L1054-L1066) - `Agent.members`, which the group agent declares"
  - "[code://packages/sdk/src/types/session.ts#L426-L437](../../../../packages/sdk/src/types/session.ts#L426-L437) - `TurnOptions.sender`, the member each message names"
  - "[code://packages/sdk/src/types/host.ts#L730](../../../../packages/sdk/src/types/host.ts#L730) - `HostOptions.usage`, the port shape `groups` copies"
  - "[code://packages/sdk/src/types/plugin.ts#L1676-L1683](../../../../packages/sdk/src/types/plugin.ts#L1676-L1683) - `registerUsage`, the call `registerGroups` copies"
  - "[code://packages/sdk/src/sessions/sessions.ts#L62](../../../../packages/sdk/src/sessions/sessions.ts#L62) - `memorySessions`, the memory default a port ships"
  - "[code://packages/bot/src/chat.ts#L576](../../../../packages/bot/src/chat.ts#L576) - `botChatAgent`, a no-model agent whose session parts the group agent copies"
---

## Objective

The host serves a group agent when it has a `groups` store: a session with no model that declares members. A person makes a group with `createSession`, sets its `members`, and every member chats in it from any client. Each message is kept in the store with its member.

## Files

- `UPDATE: packages/sdk/src/types/host.ts:730` - `HostOptions.groups`, the `GroupStore` port, with a TSDoc comment.
- `CREATE: packages/sdk/src/types/groups.ts` - `GroupStore`: a group's title and its messages, written and read by group id.
- `CREATE: packages/sdk/src/groups/memory.ts` - `memoryGroups()`, the store a host gets where it names none.
- `CREATE: packages/sdk/src/groups/agent.ts` - the group agent: `members: true`, a `title` setting, a turn that ends as it begins.
- `UPDATE: packages/sdk/src/types/plugin.ts:1676-1683` - `registerGroups(store, when?)`, beside `registerUsage`.
- `UPDATE: packages/sdk/src/plugins/plugins.ts:2338-2342` - fold `registerGroups` with `setPort`.
- `UPDATE: packages/sdk/src/host.ts` - serve the group agent where `options.groups` is set.
- `UPDATE: packages/sdk/src/index.ts` - export `memoryGroups`, `GroupStore` and the agent's provider id.
- `CREATE: packages/sdk/test/groups.test.ts` - the cases of a group.

## Steps

1. Write `GroupStore` from what the agent reads and writes: a group's head, its turns, and its list.
2. Write `memoryGroups()` over a map, as `memorySessions` keeps its rows.
3. Add `groups` to `HostOptions` and `registerGroups` to the plugin host, as `usage` is.
4. Copy the session parts of `botChatAgent` that a group needs: no model, its turns, its state.
5. Declare `members: true`, and offer a `title` setting fixed at create.
6. Keep each message with `TurnOptions.sender` as its member under `ahpd.member`, never a client's word.
7. End each turn as it begins, and fire `message` as for any session.
8. List, find and read back each group from the store, so a restart opens it again.
9. Serve the agent only where a host has `options.groups`, under one provider id.

## Validation

- `packages/sdk/test/groups.test.ts`: a person makes a group with no plugin, adds a member, and the member writes in it.
- A case checks that the store keeps each message's member, and a member a client wrote is not kept.
- Security cases: a person who is no member neither lists nor reads nor writes the group from a client.
- Security cases: the same person reaches nothing of it through `get_session_context` and `send_message`.
- A case: a member cannot change `members`, and the owner can.
- A case: a host with no `groups` store serves no group agent.
- A case: a store from `registerGroups` replaces the memory one.
- `node tools/test-run.mjs packages/sdk` passes.
- `users-read-census.test.ts` and `users-gate-tables.test.ts` name each new read of `options.users` and each new method.

## Resume
