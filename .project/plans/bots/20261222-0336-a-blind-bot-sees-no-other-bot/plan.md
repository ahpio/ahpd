---
title: A blind bot sees no other bot
domain: bots
status: built
priority: high
created: 2026-12-22
revalidated: 2026-12-22
refs:
  - "https://github.com/ahpio/ahpd/issues/780 - the report: one owner's bots are one person to the session tools"
  - "[code://packages/sdk/src/host/owners.ts#L169-L172](../../../../packages/sdk/src/host/owners.ts#L169-L172) - `ownsOrActsFor`, which counts a session that acts for the caller as the caller's"
  - "[code://packages/sdk/src/host/tooling.ts#L2128-L2145](../../../../packages/sdk/src/host/tooling.ts#L2128-L2145) - `seatShut`, the new check"
  - "git://a628e2f01 - where a bot's private session came to act for its owner, in 0.17.0, which made one owner's bots one person to the session tools"
  - "git://759ff8616 - where the session tools came to open a session by ownership"
  - "[code://packages/sdk/src/host/tooling.ts#L2836-L2850](../../../../packages/sdk/src/host/tooling.ts#L2836-L2850) - `mayOpen` of a session's tool call, next to the group `shutTo` check"
  - "[code://packages/sdk/src/tools/session.ts#L467](../../../../packages/sdk/src/tools/session.ts#L467) - `reaches`, which every session tool asks"
  - "[code://packages/bot/src/plugin.ts#L696-L705](../../../../packages/bot/src/plugin.ts#L696-L705) - `seat`, which sets a bot's `readsBots` on the host"
  - "[code://packages/bot/src/groups.ts](../../../../packages/bot/src/groups.ts) - `groupReads`, the pattern this follows for `readsGroups`"
---

## Goal

A bot sees no session of its owner's other bots, or of its owner, in the host's session tools, unless its `readsBots` is `true`.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `c0c4f47e6`.

### Gaps

- A bot's private session acts for its owner, and its tool calls are checked as that owner.
- `ownsOrActsFor` counts a session that acts for the caller as the caller's, so two bots of one owner open each other's sessions.
- The private session already speaks for the participant `bot:<slug>`, and the sessions it makes keep it.
- The host uses that participant only to shut group chats.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A per-bot setting, `readsBots` | Softov, 2026-12-22: "do as you recommend" | 01 |
| `readsBots` is `false` where absent, so a bot sees no other session until its owner says so | Softov, 2026-12-22: "But I did not choose to allow the bot to do that stuff... So I think readBots is default false then". This replaces the default `true` of the same day | 01 |
| The setting hides both ways, and a blind bot also does not see its owner's sessions that speak for nobody | Softov, 2026-12-22: "do as you recommend" | 01 |
| The host holds every participant as blind until its plugin sets it to see, and keeps the seats that see in memory | (defaulted: a seat the plugin has not set yet, after a restart, stays shut) | 01 |
| Calls stay checked as the owner for folders, grants and budgets | (defaulted: checking as the bot would break what bots do today) | 01 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-blind-seat-is-shut-out](task-01-a-blind-seat-is-shut-out.md) | done | - |

## Risks and tradeoffs

- After a restart, a bot set to see is blind until its store loads. - The plugin sets it before any private session wakes.
- Existing bots lose what they could see before. - A bot meant to read or drive other sessions needs `readsBots: true`.
- A Back in a person's talk speaks for no participant, so this check does not hold it. - It acts as that person, who is in the talk.
- A refusal says `session:others`, which the owner may hold. - The words are the host's one refusal for a session the caller may not open.

## Resume state

- **Done so far:** task 01 is built; see [implemented.md](implemented.md).
- **Next action:** CI on the PR, then Softov's review.
- **Open questions:** none.
- **Watch out for:** a new host tool that reads another session must ask `mayOpen`.

## Final verification checklist

- [ ] Two bots of one owner with no `readsBots`: neither lists nor reads the other's private session on a live daemon.
