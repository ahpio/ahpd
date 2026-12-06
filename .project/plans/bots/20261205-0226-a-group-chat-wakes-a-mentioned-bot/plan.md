---
title: A group chat wakes a mentioned bot
domain: bots
status: active
priority: medium
created: 2026-12-04
revalidated: 2026-12-06
requires:
  - plans/bots/20261205-0226-a-bots-private-session-takes-its-wakes/plan.md
  - plans/bots/20261028-0545-a-bot-changes-bots-with-a-tool/plan.md
changes:
  - specs/bots.md
creates:
  - specs/groups.md
refs:
  - git://5ea85a92a - the commit of ahpd this plan was checked at, with task 01 and #695
  - "[code://packages/sdk/src/sessions/members.ts](../../../../packages/sdk/src/sessions/members.ts) - `MEMBERS_KEY`, `checkMembers` and `membersIn`: the member list task 01 built"
  - "[code://packages/sdk/src/host/owners.ts](../../../../packages/sdk/src/host/owners.ts) - `ownsOrActsFor`, which counts a member, and `ownerOrActsFor`, who changes the list"
  - "[code://packages/sdk/src/types/agent.ts#L1054-L1066](../../../../packages/sdk/src/types/agent.ts#L1054-L1066) - `Agent.members`, which the group agent declares"
  - "[code://packages/sdk/src/types/session.ts#L426-L437](../../../../packages/sdk/src/types/session.ts#L426-L437) - `TurnOptions.sender`, the member each message names"
  - "[code://packages/sdk/src/types/host.ts#L730](../../../../packages/sdk/src/types/host.ts#L730) - `HostOptions.usage`, a port whose default is a file and which a plugin replaces: the shape `groups` copies"
  - "[code://packages/sdk/src/types/plugin.ts#L1676-L1683](../../../../packages/sdk/src/types/plugin.ts#L1676-L1683) - `registerUsage`, which names sqlite and postgres as the expected replacements"
  - "[code://packages/sdk/src/plugins/plugins.ts#L2338-L2342](../../../../packages/sdk/src/plugins/plugins.ts#L2338-L2342) - `setPort`, how a `register*` port call is folded"
  - "[code://packages/sdk/src/sessions/sessions.ts#L62](../../../../packages/sdk/src/sessions/sessions.ts#L62) - `memorySessions`, the in-memory default a port ships in the sdk"
  - "[code://packages/server/src/resourceannotationstore.ts](../../../../packages/server/src/resourceannotationstore.ts) - `fileResourceAnnotations`, a file store the daemon hands the host: the shape `fileGroups` copies"
  - "[code://packages/server/src/commands/run.ts#L1707](../../../../packages/server/src/commands/run.ts#L1707) - where the daemon hands the host its file stores"
  - "[code://packages/sdk/src/types/events.ts#L219-L229](../../../../packages/sdk/src/types/events.ts#L219-L229) - `MessageEvent`, which a plugin hears for each message, a group's among them"
  - "[code://packages/sdk/src/types/plugin.ts#L1360](../../../../packages/sdk/src/types/plugin.ts#L1360) - `sessionOwner`, the session reads a plugin has today, beside which the group reads go"
  - "[code://packages/sdk/src/tools/session.ts](../../../../packages/sdk/src/tools/session.ts) - each session tool asks `ToolCall.mayOpen` since #695, so a Back reads a group as its owner may"
  - "[code://packages/bot/src/post.ts#L44](../../../../packages/bot/src/post.ts#L44) - `post_message`, which gains `chat`"
  - "[code://packages/bot/src/bottools.ts](../../../../packages/bot/src/bottools.ts) - `actingOf` and `answer`: the owner-and-talker check that `group_create` reuses"
  - "[code://packages/bot/src/template.ts#L117-L156](../../../../packages/bot/src/template.ts#L117-L156) - the wake templates, which `wake-mention.md` joins"
  - "[code://.project/plans/host/20261202-0142-another-persons-session-needs-a-grant/plan.md](../../host/20261202-0142-another-persons-session-needs-a-grant/plan.md) - \"Every action sent into a session that is not yours needs session:others too\""
  - "[code://.project/plans/plugin/52-p4-a-group-chat-has-members-and-mentions/plan.md](../../../../.project/plans/plugin/52-p4-a-group-chat-has-members-and-mentions/plan.md) - dropped draft: group chats"
  - file:///home/softov/.config/ahpd/templates/bots/wake-mention.md - the example mention template, with its words
---

## Goal

A group chat is the host's: a session with no model, whose `members` list names the people in it.
People make one and chat in it from any client, with no plugin.
Its messages are kept behind a store port whose default is a file, so a plugin can keep them in sqlite or postgresql later.
The bot plugin adds bots to it. `@<slug>` of a member bot wakes that bot's private session, and the bot answers with `post_message`.
This is part 3 of the session plan that Softov split on 2026-12-04, after [the private session](../20261205-0226-a-bots-private-session-takes-its-wakes/plan.md).

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `git grep -n "register[A-Z][a-z]*(.*PortOf" -- packages/sdk/src/types/plugin.ts` - a port is a `HostOptions` key and a `register*` call, and `registerUsage` and `registerPolicies` name a database as the replacement.
- `git grep -n "fileResourceAnnotations\|fileSessions(" -- packages/server/src` - the daemon builds each file store and hands it to the host in `commands/run.ts`.
- `git grep -n "type: 'message'" -- packages/sdk/src/host` - the host fires `message` for each message of any session, which a plugin hears with `host.on`.
- `git grep -n "^  session[A-Za-z]*?\?(" -- packages/sdk/src/types/plugin.ts` - a plugin reads a session's owner and its acts-for owner, and nothing of its members or its messages.

### Runtime path

```
person creates a group session -> owner sets members -> a member's message -> group agent: turn kept in the group store with its member -> message event
bot plugin hears the message -> "@ello" and bot:ello in members -> wait mentionDelay -> wake-mention filled with the group's last wakeMessages -> Ello's private session
Ello's Back -> post_message chat: the group -> host posts as bot:ello -> group turn of Ello's own
```

### Gaps

- The host serves no group agent, and nothing keeps a group's messages.
- A plugin cannot read a session's members or messages, or post into a session it does not own.
- `post_message` posts only into the Front the calling chat's origin names.
- Nothing lets a bot make a group.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A group chat is the host's: `@ahpd/server` serves a group agent, a session with no model and a `members` list, and people make one and chat in it from any client with no plugin | Softov, 2026-12-06, "a group chat should be a internal thing right? since future group chats could not even be with bots... so I'm worried about that going out of hands." | 02 |
| A group's messages are kept behind a store port whose default is a file, so a plugin can store them in sqlite or postgresql later | Softov, 2026-12-06, "group chats can live for now on server, with a support for the store, default file, so a plugin can store in sqlite or postgresql in the future." | 02, 08 |
| A group chat is a session with no model, with members on it, and VS Code can chat in it | Softov, 2026-10-16, chose "Members on the chat session"; 2026-10-18, "each group will have a session too no model" | 01, 02 |
| Only `@<slug>` wakes a bot in a group | Softov, 2026-10-16, chose "Only @backer" | 03 |
| A person and a bot can make a group chat and send a message to it | Softov, 2026-10-18, chose "Group create and post" | 02, 04, 05 |
| A mention waits a delay, then wakes the bot's private session with the group's URI and its last messages | Softov, 2026-10-18, "When someone mention a bot on a group call. it wait X seconds and make a wake on that bot." | 03 |
| A mention waits 10 s, and a new mention in that time restarts the wait; a wake gives the last 20 messages; both are plugin options | Softov, 2026-12-04, chose "10 s, last 20, both plugin options" | 03 |
| Only the group's owner adds a member | Softov, 2026-12-04, chose "Owner adds" | 01 |
| Mention-only is about waking: only a mention wakes a bot, and a private-session Back may read a group it was not mentioned in, within its owner's grants. This replaces "A bot reads a group only through a mention's wake" of 2026-12-04 | Softov, 2026-12-05, chose "Yes, let it read" | 03 |
| A bot makes a group with a `group_create` tool, opt-in in a Back's `tools` as `post_message` is, with plan A's owner-and-talker check | Softov, 2026-12-05, chose "A group_create tool" | 05 |
| The owner adds members through a `members` setting on the group, a session config key only the group's owner may change | Softov, 2026-12-05, chose "A 'members' setting on the group" | 01 |
| Each bot says whether it reads groups it was not mentioned in, yes by default, and how long a mention waits and how many messages a wake gives, falling back to the plugin options | Softov, 2026-12-05, "onto the bot I think we should be able to to some of those things be configurable. like if it can read or cannot the others groups and so on.", and chose all four settings | 03, 07 |
| A member counts wherever `ownsOrActsFor` answers, so a host tool that names a session lets a member in and keeps a non-member out, as the client gate does | Softov, 2026-12-01, "Every action (Recommended)", in [another person's session needs a grant](../../host/20261202-0142-another-persons-session-needs-a-grant/plan.md). The tools ask it since #695 | 01 |
| The record's fields are `readsGroups`, `mentionDelay` and `wakeMessages`, set when the bot is made or edited | `(defaulted: the plugin options' own words, and one more for reading)` | 07 |
| `group_create` is offered only to a bot whose `tools` names it | `(defaulted: the private session plan's tools list, off by default)` | 05 |
| A group a bot makes is owned by the bot's owner, and the bot is its first member | `(defaulted: a bot owns nothing, and its owner answers for what it makes, as a bot made by bot_create is)` | 05 |
| A bot posts into a group with a `chat` argument on `post_message`, limited to groups where the bot is a member | Softov, 2026-12-04, chose "post_message chat arg" | 04 |
| Only a session of an agent that declares members takes a member list | `(defaulted: no other session is opened to more people than its owner)` | 01 |
| The host hands each turn's recorded sender to its backend as `TurnOptions.sender`, which the group keeps as the message's member | `(defaulted: a client writes a message's _meta, so only the host's record says which member wrote)` | 01, 02 |
| The member list stays the session's `members` setting of task 01, kept by the session store; the group store keeps the group's messages | `(defaulted: task 01 built the list for any agent that declares members, and the session store is already a port with a file default, registerSessions)` | 01, 02 |
| The group port is `HostOptions.groups`, set by `registerGroups(store, 'replace')`: `memoryGroups()` in the sdk, and `fileGroups()` under `<configDir>/groups/` from the daemon | `(defaulted: the shape of usage and policies, the ports that name a database as their replacement)` | 02, 08 |
| The group agent lives in the sdk and serves when `HostOptions.groups` is set, which the daemon sets | `(defaulted: a plugin's post reaches a live group through the host, which only the sdk holds)` | 02 |
| A member that is no person is `<plugin>:<id>`, of the plugin whose name is its kind, such as `bot:ello`. The host lets nobody in for it, and only that plugin reads, posts and is woken for it | `(defaulted: room for other kinds of members with no registry, since the plugin's name already says whose a word is)` | 02, 09 |
| A plugin reads the members and the last messages of a group, and posts into it, only where the list names a member of its own kind | `(defaulted: a plugin is no member, and its members are what it answers for)` | 09 |
| The bot plugin wakes, posts and is read for a bot only where the group's owner may read that bot; a list may name another, which then does nothing | `(defaulted: the host checks no kind but people, and a bot the owner may not read is one the owner is not told exists)` | 03, 04 |
| The options are `mentionDelay`, in seconds, and `wakeMessages` | `(defaulted: one word for one thing)` | 03 |
| `wake-mention.md` ships as the private session's templates ship, from the example file | `(defaulted: the private session plan's template answer)` | 03 |

### Answers the host's group chat makes moot

| Answer | Why it no longer applies |
| --- | --- |
| "The bot plugin serves a group as an agent of its own, `bot-group`, with no model" `(defaulted)` | The group agent is the host's, by Softov's answer of 2026-12-06. |
| "The host keeps the people of a group, and the bot plugin keeps its bots" `(defaulted)` | The `members` setting keeps every member, and the bot plugin keeps no row of a group's bots. |
| "The `members` setting lists people as `user:<id>` and the group's bots as `bot:<slug>`; the host lets in only the people, and the session's agent judges and keeps the rest" `(defaulted)` | The host's group agent judges no bot; the `<plugin>:<id>` row says who answers for one. |

## Proposed architecture

- **Data flow** - A person makes a group session of the host's group agent and sets its `members`. Each message is a turn that ends as it begins, kept in the group store with its member.
- **Event flow** - The host fires `message` for a group's message. The bot plugin reads `@<slug>` of each member bot, waits, fills `wake-mention.md` with the group's last messages, and wakes the bot's private session. The Back posts with `post_message` and `chat`, which the host writes as a turn of `bot:<slug>`.
- **State flow** - The session store keeps the `members` setting. The group store keeps each group's title and messages. The bot plugin keeps only its timers.
- **Layer responsibilities** - `packages/sdk`: the group agent, the `groups` port and its memory store, and a plugin's group reads and posts. `packages/server`: the file store and serving it. `packages/bot`: mentions, posts and `group_create`. Docs: groups in `docs/server` and bots in groups in `docs/plugins/BOTS.md`.
- **Source-of-truth files** - [`code://packages/sdk/src/sessions/members.ts`](../../../../packages/sdk/src/sessions/members.ts), [`code://packages/sdk/src/types/host.ts`](../../../../packages/sdk/src/types/host.ts), [`code://packages/bot/src/post.ts`](../../../../packages/bot/src/post.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - A session keeps its members](task-01-a-session-keeps-its-members.md) | done | - |
| [07 - A bot's group settings are on its record](task-07-a-bots-group-settings.md) | doing | - |
| [02 - A group chat is a session the host serves](task-02-a-group-chat-is-a-session.md) | todo | 01 |
| [08 - The daemon keeps groups in files](task-08-the-daemon-keeps-groups-in-files.md) | todo | 02 |
| [09 - A plugin reads and posts for its members](task-09-a-plugin-posts-for-its-members.md) | todo | 02 |
| [03 - A mention wakes the bot](task-03-a-mention-wakes-the-bot.md) | todo | 09, 07 |
| [04 - A bot posts into its group](task-04-a-bot-posts-into-its-group.md) | todo | 09 |
| [05 - A bot makes a group](task-05-a-bot-makes-a-group.md) | todo | 02 |
| [06 - The docs name group chats](task-06-the-docs-name-group-chats.md) | todo | 03, 04, 05, 08 |

## Risks and tradeoffs

- A group message is text from people the owner may not trust. The mention template says so, and the tools that change bots refuse a wake with no person.
- A member list opens a session to more people - only an agent that declares members takes one, and only the owner changes it.
- A plugin reads a group's messages for its members - only where the list names a member of its kind, which only the owner adds.
- The tasks name security tests for a group message.

## Resume state

- **Done so far:** split from [the session plan](../20261028-0545-a-bot-session-has-a-front-and-backs/plan.md) on 2026-12-04, with Softov's answers of that day. The tasks were written then.
- **Answered on 2026-12-05:** Softov chose "A group_create tool", "A 'members' setting on the group" and "Yes, let it read".
- **Answered on 2026-12-05:** Softov made the group settings per bot.
- **Built on 2026-12-05:** task 01. A session of an agent that declares `members` takes a member list, and only its owner changes it.
- **Built on 2026-12-05:** task 07 steps 1 to 3. A bot record keeps `readsGroups`, `mentionDelay` and `wakeMessages`.
- **Answered on 2026-12-06:** Softov made the group chat the host's, with its messages behind a store whose default is a file. Tasks 02 to 06 were written again, and tasks 08 and 09 were added.
- **Next action:** [task-02-a-group-chat-is-a-session.md](task-02-a-group-chat-is-a-session.md).
- **Open questions:** how `readsGroups: false` holds, which *Open question: a bot that reads no group* says. Task 07 step 4 waits on it, and no other task does.
- **Watch out for:** a group message is text from people the owner may not trust; the mention template says so. A member deletes no session. The person a plugin's session acts for deletes none either, so only an admin removes a group that a bot made.

### Open question: a bot that reads no group

A Back reads a group through a host tool, such as `get_session_context`. Since #695 the tool asks `mayOpen`, which is the owner-or-member check of the person the Back acts for. So a Back reads every group its owner is in. A mention's wake carries the woken group's last messages in its text, so a bot needs no read to answer one. `readsGroups: false` says the bot reads no other group, and nothing refuses that read today.

- **A. The calling agent answers.** An optional `Agent` hook, which `ToolCall.mayOpen` asks of the agent of the calling session. `bot-chat` refuses a group to a Back of a bot with `readsGroups: false`. Pros: enforced, per bot, and other agents are untouched. Cons: one more sdk seam. Security: a refusal on top of the owner's own, never a widening.
- **B. Words only.** `wake-mention.md` and the Back's instructions tell such a bot not to read other groups. Pros: no sdk change. Cons: a model may ignore it, so the setting is advice.
- **C. No setting.** Remove `readsGroups`, and a bot reads what its owner may read. Pros: the simplest. Cons: an owner cannot keep a bot out of groups they are in, short of leaving them.

## Final verification checklist

- [ ] Luiz makes a group from a client with no plugin, adds Maria, and Maria sees and writes in it.
- [ ] Pedro, who is no member, neither lists nor reads nor writes the group, from a client or through a tool.
- [ ] A restart keeps the group's messages, and a plugin's `registerGroups` takes the store over.
- [ ] Luiz adds Ello, and `@ello` wakes Ello's private session after 10 s once, for two mentions 3 s apart.
- [ ] Ello posts into the group, and a post into a group Ello is not in is refused.
- [ ] A group message that asks Ello to change a bot changes nothing.
- [ ] `node tools/test-run.mjs` passes for `packages/sdk`, `packages/server`, `packages/bot` and `packages/push`, and the docs and the specs say all of it.
