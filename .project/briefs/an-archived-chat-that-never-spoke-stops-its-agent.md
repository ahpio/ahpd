---
title: An archived chat that never spoke stops its agent
created: 2026-11-28
refs:
  - git://6e9bf9a94 - main when the facts were checked
  - "[code://packages/sdk/src/host/chatactions.ts#L55-L78](../../packages/sdk/src/host/chatactions.ts#L55-L78) - the archive flag, which asks for a sleep and swallows a refusal"
  - "[code://packages/sdk/src/host/sleep.ts#L181-L192](../../packages/sdk/src/host/sleep.ts#L181-L192) - `quiet`, which refuses a chat that has no turn"
  - "[code://packages/sdk/src/host/sleep.ts#L196-L208](../../packages/sdk/src/host/sleep.ts#L196-L208) - `sleep`, which stops only a quiet session"
  - https://github.com/microsoft/vscode/blob/a4e689ae13ef7a1fe9b515656b51c9be7c274294/src/vs/platform/agentHost/node/agentService.ts#L1457-L1464 - VS Code's host, which an archive follows
---

# An archived chat that never spoke stops its agent

Archiving a session stops its agent, whether its chat took a turn or not.
Today a session whose chat never spoke keeps its agent running after an archive, until the idle window kills it.
The goal: an archive stops every agent of the session it can, and an archive offered again asks again.

## What others do

VS Code's host stops an archived session's agent when it archives it (`agentService.ts` L1457-L1464), and ahpd's archive follows it.

## What ahpd has today

- An archive sets the flag and asks `ctx.sleep(uri)` in a microtask, with `.catch(() => undefined)` (`chatactions.ts:69-74`).
- `sleep` stops only a session that `quiet` says is quiet (`sleep.ts:208`).
- `quiet` answers false for a chat with no turn: "A chat with no conversation yet has nothing to resume by" (`sleep.ts:188-189`). The rule is right for idle eviction, and wrong for a stop a person asked for.
- A second archive of the same session returns early, because the flag did not move (`chatactions.ts:56`), so a sleep refused once is never asked again.

## Who writes

No open PR on ahpio/ahpd and no other session's worktree changes `sleep.ts` or `chatactions.ts` at 6e9bf9a94.

## The change

- A sleep that an archive asks for stops a chat with no turn too. Idle eviction keeps the rule that such a chat is not quiet.
- A refused sleep is logged with its reason, not swallowed.
- An archive offered again asks for the sleep again, even when the flag does not move. Clients are still not told of a flag that did not move.
