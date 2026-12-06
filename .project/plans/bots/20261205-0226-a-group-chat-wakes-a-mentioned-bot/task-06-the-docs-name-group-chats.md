---
title: The docs name group chats
status: todo
depends:
  - task-03-a-mention-wakes-the-bot.md
  - task-04-a-bot-posts-into-its-group.md
  - task-05-a-bot-makes-a-group.md
  - task-08-the-daemon-keeps-groups-in-files.md
layer: "docs, .project"
refs:
  - "[code://docs/plugins/BOTS.md](../../../../docs/plugins/BOTS.md) - the bot plugin's page"
  - "[code://docs/sdk/SESSIONS.md](../../../../docs/sdk/SESSIONS.md) - session grants, which gain members"
  - "[code://docs/server/PLUGINS.md](../../../../docs/server/PLUGINS.md) - the daemon's ports a plugin takes over, which gain `registerGroups`"
  - "[code://.project/specs/bots.md](../../../specs/bots.md) - the bots spec"
  - "[code://.project/plans/bots/00-bots.md](../00-bots.md) - the domain reference"
---

## Objective

The docs and the specs say what a group is, who sees it, and where its messages are kept. They say how a bot joins a group, how a mention wakes it, and how it posts and makes one.

## Files

- `UPDATE: docs/sdk/SESSIONS.md` - a session's members and what they may do, the group agent, its participants, and `ahpd.participant`.
- `UPDATE: docs/server/PLUGINS.md` - `registerGroups` among the ports a plugin takes over, and the file default.
- `UPDATE: docs/plugins/BOTS.md` - a bot in a group, mentions, the two options, the bot's three group fields, `post_message`'s `chat` and `group_create`.
- `CREATE: .project/specs/groups.md` - scenarios "A group chat", "Participants and members", "Who reads a group" and "A plugin's participant posts".
- `UPDATE: .project/specs/sessions-and-chats.md` - a session's members, and the participant a plugin's session speaks for.
- `UPDATE: .project/specs/plugin-contract.md` - `registerGroups`, the five group calls and `participants_changed`.
- `UPDATE: .project/specs/bots.md` - scenarios "A mention wakes a bot", "A bot posts into a group" and "A bot makes a group".
- `UPDATE: .project/plans/bots/00-bots.md` - the glossary's group, member and participant, and the known gaps.
- `UPDATE: docs/updates/v0_17.md` - one line for each change a person sees, or the next release's file where one exists.

## Steps

1. Write the member rule and the group agent in `docs/sdk/SESSIONS.md`.
2. Write `registerGroups` and `<configDir>/groups/` in `docs/server/PLUGINS.md`.
3. Write a bot in a group in `docs/plugins/BOTS.md`.
4. Write `specs/groups.md` from the spec template, and change the three specs the plan's `changes` names.
5. Add "group", "member" and "participant" to the domain glossary, and remove the line from *Known gaps*.
6. Run the prose linter on the `.project` files.

## Validation

- `node tools/test-run.mjs packages/bot` passes, `bot-docs.test.ts` among them.
- The prose linter reports nothing on the `.project` files.

## Resume
