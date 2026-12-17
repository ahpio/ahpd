---
title: An ACP session shows its account plan
created: 2026-12-17
refs:
  - git://5e33856d0 - the commit of ahpd the facts were checked at
  - "[code://packages/agent-acp/src/mapping.ts#L597-L608](../../packages/agent-acp/src/mapping.ts#L597-L608) - `usage_update` gives only `ahpd.context` and `ahpd.cost` to the turn's usage"
  - "[code://packages/agent-acp/src/adapter.ts#L105-L116](../../packages/agent-acp/src/adapter.ts#L105-L116) - `measure`: a login's usage command runs once"
  - "[code://packages/agent-acp/src/adapter.ts#L165-L180](../../packages/agent-acp/src/adapter.ts#L165-L180) - `measure` runs when the login's view opens and when its check runs, and at no other time"
  - "[code://packages/agent-acp/src/logins.ts#L482-L520](../../packages/agent-acp/src/logins.ts#L482-L520) - `noted` and `measured` keep a login's plan for its view"
  - "[code://packages/agent-acp/src/agent.ts#L236-L242](../../packages/agent-acp/src/agent.ts#L236-L242) - the agent's probe reads the row's usage command once, for the agent's view"
  - "[code://packages/agent-acp/src/facts.ts#L40-L58](../../packages/agent-acp/src/facts.ts#L40-L58) - `keep` holds a program's facts and tells listeners only when a fact changed"
  - "[code://packages/agent-acp/src/presets.ts#L410](../../packages/agent-acp/src/presets.ts#L410) - the Antigravity row reads its usage with `agy usage --json`"
  - "[code://packages/agent-acp/src/session.ts#L278](../../packages/agent-acp/src/session.ts#L278) - `sessionState` puts no plan and no account in `_meta`"
  - "[code://packages/agent-claude/src/session/query.ts#L1106-L1130](../../packages/agent-claude/src/session/query.ts#L1106-L1130) - the Claude agent's `usageMeta`, the shape to follow"
---

# An ACP session shows its account plan

Softov runs Antigravity through agent-acp, and its usage does not update (2026-12-17: "its acp antigravity. it does not update the consume").
An ACP session also shows less than a Claude session (2026-12-17: "Agy / acp does not populate some info").
In ahpw, a Claude session's Usage view shows the context breakdown and the plan windows, and an Antigravity session shows only its messages.
The plan comes to the session through its state, so VS Code shows it too.
It updates only watched sessions, as [Claude sessions of one account show one plan](claude-sessions-of-one-account-show-one-plan.md) says.

## What others do

- The Claude agent puts the plan windows in `quotaSnapshots` and the plan type in `ahpd.account` ([`code://packages/agent-claude/src/session/query.ts`](../../packages/agent-claude/src/session/query.ts#L1106-L1130)).
  Both go in the session's `_meta` and in each turn's usage `_meta`. This change follows it.
- ACP's `usage_update` carries the context used and its size, and a cost. It carries no plan windows.
- Antigravity says its plan windows with `agy usage --json` ([`code://packages/agent-acp/src/presets.ts`](../../packages/agent-acp/src/presets.ts#L410)).

## What ahpd has today

- A turn's usage holds `ahpd.context` and `ahpd.cost` from `usage_update` ([`code://packages/agent-acp/src/mapping.ts`](../../packages/agent-acp/src/mapping.ts#L597-L608)). It has no context breakdown, no `quotaSnapshots` and no `ahpd.account`.
- The session's state has no plan and no account in `_meta` ([`code://packages/agent-acp/src/session.ts`](../../packages/agent-acp/src/session.ts#L278)).
- A login reads its usage when its view opens and when its check runs ([`code://packages/agent-acp/src/adapter.ts`](../../packages/agent-acp/src/adapter.ts#L165-L180)). An open view is not read again, so its windows stop moving.
- An agent reads its usage once, in its probe, for the agent's view ([`code://packages/agent-acp/src/agent.ts`](../../packages/agent-acp/src/agent.ts#L236-L242)).
- A login's plan lives in `logins.ts`, and an agent's in `facts.ts` ([`code://packages/agent-acp/src/logins.ts`](../../packages/agent-acp/src/logins.ts#L482-L520), [`code://packages/agent-acp/src/facts.ts`](../../packages/agent-acp/src/facts.ts#L40-L58)). No session reads either.
- `keep` in `facts.ts` tells its listeners only when a fact changed.

## Who writes

| Writer | Files | What this change does to it |
| --- | --- | --- |
| This branch, main at `5e33856d0` | `agent-acp/src/adapter.ts`, `logins.ts`, `facts.ts`, `session.ts`, `session/turn.ts` | The change is here. No open branch touches these files at this commit. |
| [Claude sessions of one account show one plan](claude-sessions-of-one-account-show-one-plan.md) | `sdk/src/host` | Both may need the same way to ask whether a session is watched. |
| [An ACP agent shows its account on its agent](../ideas/an-acp-agent-shows-its-account-on-its-agent.md) | `agent-acp/src/views.ts` | The agent view reads the same plan copy. |

## The change

- The plan has one copy for each account. A login is keyed by its connector and its fingerprint, as `logins.ts` does today. An agent on the program's own sign-in is keyed by its program.
- A session reads the plan of its account. Its state's `_meta` gets `quotaSnapshots` and `ahpd.account`, the Claude agent's keys.
  Each turn's usage `_meta` gets the plan as it was at that turn.
- When a read changes the plan, each watched session of that account sends `session/metaChanged`. A session that no client watches sends nothing, and gets the plan when a client subscribes.
- The usage command runs at most once a minute for each account.
  It runs while a watched session, the login's view or the agent's view needs it, and when a turn ends.
- The login's view, the agent's view and the sessions show the same copy.
- A program that names no usage command shows no plan, as today.

## Open points

- How a backend knows that a session is watched, as in [Claude sessions of one account show one plan](claude-sessions-of-one-account-show-one-plan.md).
- Which other `_meta` keys an ACP session can fill, such as a context breakdown. ACP gives only the context used and its size. Not checked for any agent.
- Whether `agy usage --json` once a minute is acceptable to Antigravity. The command takes up to `CONNECTOR_USAGE_READ_MS`, 30 s. Not checked against its rate limits.
