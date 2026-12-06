---
title: A plugin reads and posts for its members
status: todo
depends:
  - task-02-a-group-chat-is-a-session.md
layer: "packages/sdk"
refs:
  - "[code://packages/sdk/src/types/plugin.ts#L1360](../../../../packages/sdk/src/types/plugin.ts#L1360) - `sessionOwner`, beside which the group reads go"
  - "[code://packages/sdk/src/types/events.ts#L219-L229](../../../../packages/sdk/src/types/events.ts#L219-L229) - `MessageEvent`, what a plugin hears of each message"
  - "[code://packages/sdk/src/sessions/members.ts](../../../../packages/sdk/src/sessions/members.ts) - `membersIn`, the list a read answers"
---

## Objective

A plugin reads the members and the last messages of a group, and posts into it as a member of its own kind. Its own kind is `<plugin>:<id>`, the plugin's name before the colon. The host refuses each call for a group whose list names no member of that kind.

## Files

- `UPDATE: packages/sdk/src/types/plugin.ts:1360` - `groupMembers(uri)`, `groupMessages(uri, last)` and `groupPost(uri, member, text)`, with TSDoc comments.
- `UPDATE: packages/sdk/src/plugins/plugins.ts` - the three calls, each checked against the plugin's name.
- `UPDATE: packages/sdk/src/groups/agent.ts` - a post: a turn of the member's own, kept and said as any message.
- `CREATE: packages/sdk/test/plugin-groups.test.ts` - the cases of a plugin's group calls.

## Steps

1. Answer `groupMembers` with the group's `members`, or nothing for a session that is no group.
2. Refuse `groupMessages` and `groupPost` unless the list names a member of the plugin's own kind.
3. Refuse a `groupPost` whose member is not `<plugin>:<id>` of the calling plugin, or not in the list.
4. Post as a turn of the member's own: an agent message, the text as its answer, and `ahpd.member` set.
5. Fire `message` for a post too, so another plugin hears it.

## Validation

- `packages/sdk/test/plugin-groups.test.ts`: the plugin `bot` posts as `bot:ello` into a group whose list names it.
- A security case: the host refuses a post as `bot:ello` where the list does not name it.
- A security case: the host refuses a post as `user:luiz` or as `other:x`.
- A security case: a plugin reads no messages of a group that names no member of its kind.
- A case checks that the store keeps a post with its member, and reads it back after a restart.
- `node tools/test-run.mjs packages/sdk` passes.

## Resume
