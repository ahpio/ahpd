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
  - "[code://packages/sdk/src/host/tooling.ts#L2836-L2850](../../../../packages/sdk/src/host/tooling.ts#L2836-L2850) - `mayOpen` of a session's tool call, next to the group `shutTo` check"
  - "[code://packages/sdk/src/tools/session.ts#L467](../../../../packages/sdk/src/tools/session.ts#L467) - `reaches`, which every session tool asks"
  - "[code://packages/bot/src/plugin.ts#L696-L705](../../../../packages/bot/src/plugin.ts#L696-L705) - `seat`, which sets a bot's `readsBots` on the host"
  - "[code://packages/bot/src/groups.ts](../../../../packages/bot/src/groups.ts) - `groupReads`, the pattern this follows for `readsGroups`"
---

## Goal

A bot with `readsBots: false` and its owner's other bots do not see each other's sessions in the host's session tools.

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
| A per-bot setting, `readsBots`, default `true` | Softov, 2026-12-22: "do as you recommend" | 01 |
| The setting hides both ways, and a blind bot also does not see its owner's sessions that speak for nobody | Softov, 2026-12-22: "do as you recommend" | 01 |
| The host holds the blind seats in memory, and the plugin sets them at load | (defaulted: `readsGroups` is copied by the plugin the same way) | 01 |
| Calls stay checked as the owner for folders, grants and budgets | (defaulted: checking as the bot would break what bots do today) | 01 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-blind-seat-is-shut-out](task-01-a-blind-seat-is-shut-out.md) | done | - |

## Risks and tradeoffs

- After a restart, the seats are open until the bot plugin's store loads. - The plugin sets them before it wakes any private session.
- A refusal says `session:others`, which the owner may hold. - The words are the host's one refusal for a session the caller may not open.

## Resume state

- **Done so far:** task 01 is built; see [implemented.md](implemented.md).
- **Next action:** CI on the PR, then Softov's review.
- **Open questions:** none.
- **Watch out for:** a new host tool that reads another session must ask `mayOpen`.

## Final verification checklist

- [ ] Two bots of one owner, one with `readsBots: false`: neither lists nor reads the other's private session on a live daemon.
