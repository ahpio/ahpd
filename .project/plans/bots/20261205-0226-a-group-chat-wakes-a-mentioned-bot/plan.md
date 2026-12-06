---
title: A group chat wakes a mentioned bot
domain: bots
status: active
priority: medium
created: 2026-12-04
revalidated: 2026-12-05
requires:
  - plans/bots/20261205-0226-a-bots-private-session-takes-its-wakes/plan.md
  - plans/bots/20261028-0545-a-bot-changes-bots-with-a-tool/plan.md
changes:
  - specs/bots.md
creates: []
refs:
  - git://f737613e2 - the commit of ahpd this plan was checked at
  - "[code://packages/sdk/src/host/gate.ts#L608-L620](../../../../packages/sdk/src/host/gate.ts#L608-L620) - `ownsSession`, the one check of whose a session is"
  - "[code://packages/sdk/src/host/routing.ts#L251-L262](../../../../packages/sdk/src/host/routing.ts#L251-L262) - `sessionVisible`, which shows a session to its owner only"
  - "[code://packages/sdk/src/host/actions.ts#L216](../../../../packages/sdk/src/host/actions.ts#L216) - an action in another's session needs `session:others`"
  - "[code://packages/sdk/src/host/admission.ts#L416](../../../../packages/sdk/src/host/admission.ts#L416) - the same check at admission"
  - "[code://packages/sdk/src/types/agent.ts#L1006](../../../../packages/sdk/src/types/agent.ts#L1006) - `Agent`, where an agent declares that its sessions take members"
  - "[code://packages/bot/src/chat.ts#L572](../../../../packages/bot/src/chat.ts#L572) - `botChatAgent`, the agent with no model that a group agent copies"
  - "[code://packages/bot/src/post.ts#L44-L97](../../../../packages/bot/src/post.ts#L44-L97) - `post_message`, which gains `chat`"
  - "[code://packages/bot/src/bottools.ts#L112-L178](../../../../packages/bot/src/bottools.ts#L112-L178) - `actingOf` and `answer`: the owner-and-talker check that `group_create` reuses"
  - "[code://docs/sdk/SESSIONS.md#L198-L213](../../../../docs/sdk/SESSIONS.md#L198-L213) - session grants are by role, and a session has no member list"
  - "[code://.project/plans/plugin/52-p4-a-group-chat-has-members-and-mentions/plan.md](../../../../.project/plans/plugin/52-p4-a-group-chat-has-members-and-mentions/plan.md) - dropped draft: group chats"
  - file:///home/softov/.config/ahpd/templates/bots/wake-mention.md - the example mention template, with its words
---

## Goal

A group chat is a session with no model, with people and bots as members.
`@<slug>` in it wakes that bot's private session after a delay, with the group and its last messages.
The bot answers into the group with `post_message`.
This is part 3 of the session plan that Softov split on 2026-12-04, after [the private session](../20261205-0226-a-bots-private-session-takes-its-wakes/plan.md).

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `git grep -n "ownsSession" -- packages/sdk/src/host` - one check in `gate.ts`, asked by routing, actions and admission.
- `git grep -n "members" -- packages/sdk/src/types/session*.ts` - a session has no member list.
- `ls ~/.config/ahpd/templates/bots/` - `wake-mention.md`, with `{{group}}`, `{{from}}`, `{{time}}`, `{{count}}` and `{{messages}}`.

### Runtime path

```
owner creates a bot-group session -> adds people and bots -> a member writes "@ello ..." -> wait mentionDelay -> wake-mention filled -> Ello's private session -> post_message chat: the group -> group turn
```

### Gaps

- A session has no member list, and only its owner, or a holder of `session:others`, sees it.
- No agent serves a group, and no message is read for a mention.
- `post_message` posts only into the Front the calling chat's origin names.
- Nothing lets a bot make a group.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A group chat is a session with no model, with members on it, and VS Code can chat in it | Softov, 2026-10-16, chose "Members on the chat session"; 2026-10-18, "each group will have a session too no model" | 01, 02 |
| Only `@<slug>` wakes a bot in a group | Softov, 2026-10-16, chose "Only @backer" | 03 |
| A person and a bot can make a group chat and send a message to it | Softov, 2026-10-18, chose "Group create and post" | 02, 04, 05 |
| A mention waits a delay, then wakes the bot's private session with the group's URI and its last messages | Softov, 2026-10-18, "When someone mention a bot on a group call. it wait X seconds and make a wake on that bot." | 03 |
| A mention waits 10 s, and a new mention in that time restarts the wait; a wake gives the last 20 messages; both are plugin options | Softov, 2026-12-04, chose "10 s, last 20, both plugin options" | 03 |
| Only the group's owner adds a member | Softov, 2026-12-04, chose "Owner adds" | 01, 02 |
| Mention-only is about waking: only a mention wakes a bot, and a private-session Back may read a group it was not mentioned in, within its owner's grants. This replaces "A bot reads a group only through a mention's wake" of 2026-12-04 | Softov, 2026-12-05, chose "Yes, let it read" | 03 |
| A bot makes a group with a `group_create` tool, opt-in in a Back's `tools` as `post_message` is, with plan A's owner-and-talker check | Softov, 2026-12-05, chose "A group_create tool" | 05 |
| The owner adds members through a `members` setting on the group, a session config key only the group's owner may change | Softov, 2026-12-05, chose "A 'members' setting on the group" | 01, 02 |
| Each bot says whether it reads groups it was not mentioned in, yes by default, and how long a mention waits and how many messages a wake gives, falling back to the plugin options | Softov, 2026-12-05, "onto the bot I think we should be able to to some of those things be configurable. like if it can read or cannot the others groups and so on.", and chose all four settings | 03, 07 |
| The record's fields are `readsGroups`, `mentionDelay` and `wakeMessages`, set when the bot is made or edited | `(defaulted: the plugin options' own words, and one more for reading)` | 07 |
| `group_create` is offered only to a bot whose `tools` names it | `(defaulted: the private session plan's tools list, off by default)` | 05 |
| A group a bot makes is owned by the bot's owner, and the bot is its first member | `(defaulted: a bot owns nothing, and its owner answers for what it makes, as a bot made by bot_create is)` | 05 |
| A bot posts into a group with a `chat` argument on `post_message`, limited to groups where the bot is a member | Softov, 2026-12-04, chose "post_message chat arg" | 04 |
| The `members` setting lists people as `user:<id>` and the group's bots as `bot:<slug>`; the host lets in only the people, and the session's agent judges and keeps the rest | `(defaulted: Softov's one setting for the members a group has, and a bot is no principal the host could check)` | 01, 02 |
| The host hands each turn's recorded sender to its backend as `TurnOptions.sender` | `(defaulted: a client writes a message's _meta, so only the host's record says which member wrote)` | 01, 02 |
| A member counts wherever `ownsOrActsFor` answers, so a host tool that names a session lets a member in and keeps a non-member out, as the client gate does | Softov, 2026-12-01, "Every action (Recommended)", in [another person's session needs a grant](../../host/20261202-0142-another-persons-session-needs-a-grant/plan.md). The tools take it on branch `host/a-session-tool-reaches-only-what-it-lists` | 01 |
| The bot plugin serves a group as an agent of its own, `bot-group`, with no model | `(defaulted: the bot plugin serves bot-chat the same way)` | 02 |
| Only a session of an agent that declares members takes a member list | `(defaulted: no other session is opened to more people than its owner)` | 01 |
| The host keeps the people of a group, and the bot plugin keeps its bots | `(defaulted: a member the host checks is a principal, and a bot is none)` | 01, 02 |
| The options are `mentionDelay`, in seconds, and `wakeMessages` | `(defaulted: one word for one thing)` | 03 |
| `wake-mention.md` ships as the private session's templates ship, from the example file | `(defaulted: the private session plan's template answer)` | 03 |

## Proposed architecture

- **Data flow** - The owner makes a `bot-group` session and adds members. A member's message is a turn of the group. The bot plugin reads each message for `@<slug>` of a bot member.
- **Event flow** - A mention starts or restarts a timer for that group and bot. When it fires, the plugin fills `wake-mention.md` and sends it to the bot's private session. The Back posts with `post_message` and `chat`.
- **State flow** - The host keeps the people on the session. The bot plugin keeps the group's bots in a row.
- **Layer responsibilities** - `packages/sdk`: a session's members and the access they get. `packages/bot`: the group agent, the mention, the post and the bots of a group. `docs/plugins/BOTS.md`: groups.
- **Source-of-truth files** - [`code://packages/sdk/src/host/gate.ts`](../../../../packages/sdk/src/host/gate.ts), [`code://packages/bot/src/post.ts`](../../../../packages/bot/src/post.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - A session keeps its members](task-01-a-session-keeps-its-members.md) | done | - |
| [02 - A group chat is a session of the bot plugin](task-02-a-group-chat-is-a-session.md) | todo | 01 |
| [03 - A mention wakes the bot](task-03-a-mention-wakes-the-bot.md) | todo | 02, 07 |
| [04 - A bot posts into its group](task-04-a-bot-posts-into-its-group.md) | todo | 02 |
| [05 - A bot makes a group](task-05-a-bot-makes-a-group.md) | todo | 02 |
| [06 - The docs name group chats](task-06-the-docs-name-group-chats.md) | todo | 03, 04, 07 |
| [07 - A bot's group settings are on its record](task-07-a-bots-group-settings.md) | doing | - |

## Risks and tradeoffs

- A group message is text from people the owner may not trust. The mention template says so, and the tools that change bots refuse a wake with no person.
- A member list opens a session to more people - only an agent that declares members takes one, and only the owner changes it.
- The tasks name security tests for a group message.

## Resume state

- **Done so far:** split from [the session plan](../20261028-0545-a-bot-session-has-a-front-and-backs/plan.md) on 2026-12-04, with Softov's answers of that day. The tasks were written then.
- **Answered on 2026-12-05:** Softov chose "A group_create tool", "A 'members' setting on the group" and "Yes, let it read". Task 05 is unblocked.
- **Answered on 2026-12-05:** Softov made the group settings per bot. Task 07 was added.
- **Built on 2026-12-05:** task 01. A session of an agent that declares `members` takes a member list, and only its owner changes it.
- **Built on 2026-12-05:** task 07 steps 1 to 3. A bot record keeps `readsGroups`, `mentionDelay` and `wakeMessages`.
- **Next action:** [task-02-a-group-chat-is-a-session.md](task-02-a-group-chat-is-a-session.md), then tasks 04 and 05. Task 07 step 4 waits on Softov.
- **Open questions:** how `readsGroups: false` refuses a Back's read of another group waits on Softov, so task 07 step 4 is not built. A host tool reaches a group only through `mayOpen` once `host/a-session-tool-reaches-only-what-it-lists` merges into main.
- **Watch out for:** a group message is text from people the owner may not trust; the mention template says so. A member deletes no session. The person a plugin's session acts for deletes none either, so only an admin removes a group that a bot made.

## Final verification checklist

- [ ] Luiz makes a group, adds Maria and Ello, and Maria sees and writes in it.
- [ ] Pedro, who is no member, does not see the group.
- [ ] `@ello` wakes Ello's private session after 10 s once, for two mentions 3 s apart.
- [ ] Ello posts into the group, and a post into a group Ello is not in is refused.
- [ ] A group message that asks Ello to change a bot changes nothing.
- [ ] `node tools/test-run.mjs packages/bot` and `packages/sdk` pass, and the docs and the spec say all of it.
