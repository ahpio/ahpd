---
title: Archive and agent-off sleep - implemented
date: 2026-11-28
refs:
  - git://670deeb69 - the base the build is on
  - "[code://packages/sdk/src/host/sleep.ts](../../../../packages/sdk/src/host/sleep.ts)"
  - "[code://packages/sdk/src/host/chatactions.ts](../../../../packages/sdk/src/host/chatactions.ts)"
  - "[code://packages/sdk/src/agents/channel.ts](../../../../packages/sdk/src/agents/channel.ts)"
  - "[code://packages/sdk/src/host.ts](../../../../packages/sdk/src/host.ts)"
  - "[code://packages/server/src/commands/options.ts](../../../../packages/server/src/commands/options.ts)"
---

An archive stops the agent of a session whose chat never took a turn, and an archive offered again asks for the sleep again.
A refused sleep is logged with its reason.
Turning an agent off puts its running sessions to sleep at once, a running turn stopped, by the new root config key `agentOffSessions`.
`finish` keeps the old behaviour, and a push of the key applies at the next disable.

## What was built

- [`code://packages/sdk/src/host/sleep.ts`](../../../../packages/sdk/src/host/sleep.ts) - `SleepReason` is `idle`, `archive` or `agentOff`. `awake` says why a session may not sleep for a reason. `sleep(uri, reason)` logs a refusal, and stops a running turn for `agentOff`.
- [`code://packages/sdk/src/host/chatactions.ts`](../../../../packages/sdk/src/host/chatactions.ts) - `archivedSleep` asks the `archive` sleep on every archive offer, a moved flag or not, and logs a failed sleep.
- [`code://packages/sdk/src/agents/channel.ts`](../../../../packages/sdk/src/agents/channel.ts) - the optional `turnedOff` option, called for an open record that a sync finds turned off, before the fold.
- [`code://packages/sdk/src/host.ts`](../../../../packages/sdk/src/host.ts) - `ctx.agentOffSessions` from `HostOptions.agentOffSessions`, and `Host.agentTurnedOff`, which sleeps each session on the agent under `sleep`.
- [`code://packages/sdk/src/host/actions.ts`](../../../../packages/sdk/src/host/actions.ts) - a `root/configChanged` push sets `ctx.agentOffSessions`.
- [`code://packages/server/src/commands/options.ts`](../../../../packages/server/src/commands/options.ts) - the `agentOffSessions` field, flag `--agent-off-sessions`, default `sleep`.
- [`code://packages/server/src/rootconfig.ts`](../../../../packages/server/src/rootconfig.ts) - the key is a daemon key that applies live.
- [`code://packages/server/src/commands/run.ts`](../../../../packages/server/src/commands/run.ts) - the host option, and the channel's `turnedOff` calls `host.agentTurnedOff`.
- [`code://docs/sdk/HOST.md`](../../../../docs/sdk/HOST.md), [`code://docs/server/CONFIGURE.md`](../../../../docs/server/CONFIGURE.md) and [`code://docs/plugins/PLUGINS.md`](../../../../docs/plugins/PLUGINS.md) - the key, and what a disable does to the sessions.

## Verified

- `packages/sdk/test/session-sleep.test.ts` passes 29 of 29, with three new cases. An archive sleeps a session that never spoke. The sweep keeps such a session awake. A second archive offer sleeps a session whose first sleep was refused and logged.
- `packages/sdk/test/agents-channel.test.ts` passes 60 of 60, with two new cases. A disable sleeps a watched session and cancels its running turn, and the session resumes its conversation once the agent is on. Under `finish` the turn completes and nothing is closed.
- The sdk suite passes 5463 tests in 297 files, 6 skipped.
- The server suite passes 2010 tests in 102 files, 2 skipped.
- `pnpm -s typecheck` passes.

## Departures from the plan

- Task 01 Steps - the residency also lets an archived session go by the `archive` rule. A chat with no turn does not keep an archived session resident.
- Task 01 Steps - an archive offered again on a sleeping session asks again for its tree to be given back, as the first archive does.
- Task 02 Steps - an `agentOff` sleep ignores a watching client, a waker's hold, a pending message, a person being asked and work in hand. It still refuses a session that is restarting, closing or waking. It also refuses a chat whose `resumable()` is false, since that chat would lose its conversation. A refusal is logged, and the session runs on as under `finish`.
- Task 02 Steps - a running turn is stopped as a client's stop is. The host says `chat/turnCancelled` on the chat and calls `abort()`, then the sleep closes the chat with `stopping`.
- Task 02 Files - the disable is seen in the channel's sync, before the fold, so a paused record turned off sleeps its sessions too.
- Task 02 Files - the key also goes through `config.ts`, `run.ts`, `rootconfig.ts`, `types/host.ts`, `context.ts`, `actions.ts`, `host.ts`, `docs/server/CONFIGURE.md` and `docs/plugins/PLUGINS.md`, as `silentClients` did.
- Task 02 Files - `docs/updates/v0_16.md` was not changed, by the coordinator's instruction.

## Left for later

- The rc.2 release note that says the default changed and how to keep `finish`.
