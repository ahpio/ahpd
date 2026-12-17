---
title: Claude sessions of one account show one plan
created: 2026-12-17
refs:
  - git://5e33856d0 - the commit of ahpd the facts were checked at
  - "[code://packages/agent-claude/src/session/limits.ts#L40-L58](../../packages/agent-claude/src/session/limits.ts#L40-L58) - `plans` is keyed by a login's connector and token; `own` keeps one plan for each session on the CLI's own sign-in"
  - "[code://packages/agent-claude/src/session/limits.ts#L271-L300](../../packages/agent-claude/src/session/limits.ts#L271-L300) - `refreshLimits`: the usage request, at most once a minute for each plan"
  - "[code://packages/agent-claude/src/session/limits.ts#L309-L322](../../packages/agent-claude/src/session/limits.ts#L309-L322) - `publish`: a changed plan goes to the login's connector view only"
  - "[code://packages/agent-claude/src/session/query.ts#L1052-L1064](../../packages/agent-claude/src/session/query.ts#L1052-L1064) - `introduce`: a session reads the account and the usage when its CLI starts"
  - "[code://packages/agent-claude/src/session/query.ts#L1106-L1130](../../packages/agent-claude/src/session/query.ts#L1106-L1130) - `usageMeta` and `sayMeta`: the session's `_meta` gets the plan, and `session/metaChanged` goes out only when the text changed"
  - "[code://packages/agent-claude/src/session/query.ts#L1708](../../packages/agent-claude/src/session/query.ts#L1708) - after a turn ends, the session reads the usage and says its own `_meta`"
  - "[code://packages/agent-claude/src/session.ts#L272-L315](../../packages/agent-claude/src/session.ts#L272-L315) - `sessionState` puts the usage keys in `_meta` when the state is served"
  - "[code://packages/sdk/src/host/sessiongc.ts#L93-L100](../../packages/sdk/src/host/sessiongc.ts#L93-L100) - `hasSessionSubscribers`: the host knows whether a connection watches a session"
  - "[code://packages/sdk/src/host.ts#L1940-L1950](../../packages/sdk/src/host.ts#L1940-L1950) - each subscribe passes through `snapshotOf`, which asks the backend for the session's state"
---

# Claude sessions of one account show one plan

Softov runs two Claude sessions on one account, and their Usage views disagree on the plan windows (2026-12-17).
One session read the weekly window later than the other, and shows more usage.
He wants one copy of the plan for each account, and each session to keep only its own usage.
His words (2026-12-17): "its suppose to kept only its session usage while account be something 'global' onto the account".
The fix reaches every client through the session's state, because VS Code shows only what the protocol carries.
His words (2026-12-17): "you proposed a change onto the protocol it does not work to show info on vscode. so its not acceptable".
The update goes only to watched sessions, and only when the plan changed.
His words (2026-12-17): "the update action can be also a thing 'only if necessary'".

## What others do

- Claude Code reads the plan usage at `GET /api/oauth/usage` on each `/usage`, in each CLI process. Two CLIs read at two times, so they can show two values. [The brief on a Claude login](a-claude-login-shows-its-account-and-plan.md) names the endpoint.
- VS Code keeps the Copilot quotas in one service for each window, and every chat in that window reads it. Not checked at a commit.

## What ahpd has today

- A session through a login connector reads and writes the plan of its login, keyed by the connector and its token ([`code://packages/agent-claude/src/session/limits.ts`](../../packages/agent-claude/src/session/limits.ts#L40-L58)). Two sessions on one login share one plan.
- A session on the CLI's own sign-in keeps a plan of its own, in `own` ([`code://packages/agent-claude/src/session/limits.ts`](../../packages/agent-claude/src/session/limits.ts#L40-L58)). Two such sessions read the same account and keep two plans.
- All sessions on the CLI's own sign-in, on one daemon user, use one `CLAUDE_CONFIG_DIR` or `~/.claude`, so they sign in to one account.
- A session reads the usage when its CLI starts and after each of its turns, at most once a minute for each plan ([`code://packages/agent-claude/src/session/limits.ts`](../../packages/agent-claude/src/session/limits.ts#L271-L300)).
- A session says its `_meta` only after its own reads ([`code://packages/agent-claude/src/session/query.ts`](../../packages/agent-claude/src/session/query.ts#L1106-L1130)). A shared plan that another session read later does not reach it until its own next turn.
- `publish` tells the login's connector view of a changed plan, and no session ([`code://packages/agent-claude/src/session/limits.ts`](../../packages/agent-claude/src/session/limits.ts#L309-L322)).
- `sessionState` reads the plan when the host serves the state ([`code://packages/agent-claude/src/session.ts`](../../packages/agent-claude/src/session.ts#L272-L315)). A client that subscribes gets the plan as it is then.
- The host knows whether a connection watches a session ([`code://packages/sdk/src/host/sessiongc.ts`](../../packages/sdk/src/host/sessiongc.ts#L93-L100)). A backend cannot ask it.
- `sayMeta` sends nothing when the usage keys did not change ([`code://packages/agent-claude/src/session/query.ts`](../../packages/agent-claude/src/session/query.ts#L1124-L1130)).

## Who writes

| Writer | Files | What this change does to it |
| --- | --- | --- |
| This branch, main at `5e33856d0` | `agent-claude/src/session/limits.ts`, `session/query.ts` | The change is here. No open branch touches these files at this commit. |
| [The brief on a Claude login](a-claude-login-shows-its-account-and-plan.md) | `agent-claude/src/session/limits.ts` | It adds a connector read of the usage. That read writes into the one plan of the account. |
| [An ACP session shows its account plan](an-acp-session-shows-its-account-plan.md) | `sdk/src/host` | Both may need the same way to ask whether a session is watched. |

## The change

- The plan has one copy for each account. A login is keyed as today. The CLI's own sign-in is keyed by its config folder, `CLAUDE_CONFIG_DIR` or `~/.claude`.
- A session keeps only its own usage: the context breakdown and its turns' tokens. It reads the plan of its account.
- When a read changes the plan, each watched session of that account sends `session/metaChanged`. A session that no client watches sends nothing.
- A session that a client subscribes to later gets the plan in its state, as `sessionState` gives it today.
- A plan that did not change sends nothing, as `sayMeta` does today.
- The usage is read at most once a minute for each account, while a session of that account is watched. With no watched session, it is read when a turn ends, as today.
- The connector view and the sessions show the same copy.
- A turn's usage `_meta` keeps the plan as it was at that turn. It is a record of that turn.

## Open points

- How a backend knows that a session is watched. One way: the host gives the backend a `watched(uri)` question, or tells it on the first subscribe and the last unsubscribe. Sending `session/metaChanged` to every session of the account costs little, because the host sends it only to subscribers. Softov chose to send only to watched sessions; the way is not chosen.
- Whether a read on a timer may run while no turn runs. The usage request is experimental in the SDK, and its CLI must be running for the session.
