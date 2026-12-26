---
title: A connector action with no session can be refused where a session would ask
domain: plugin
status: built
priority: high
created: 2026-12-26
revalidated: 2026-12-26
requires:
  - plans/plugin/20261226-0913-an-action-says-its-effect/plan.md
changes:
  - specs/host-tools.md
refs:
  - git://64aee3813 - the Instagram connector brief, .project/briefs/an-instagram-connector.md: *Changes to ahpd*, the row for asking on every path
  - "[code://packages/sdk/src/host/tooling.ts#L3550](../../../../packages/sdk/src/host/tooling.ts#L3550) - `refusingWhereItAsks`, the check on a sessionless action tool"
  - "[code://packages/sdk/src/host/tooling.ts#L3501](../../../../packages/sdk/src/host/tooling.ts#L3501) - how `/mcp` already refuses another host tool the rule names"
  - "[code://packages/sdk/src/types/host.ts#L1285](../../../../packages/sdk/src/types/host.ts#L1285) - `sessionlessActionAsks`"
  - "[code://packages/server/src/rootconfig.ts#L85](../../../../packages/server/src/rootconfig.ts#L85) - the key is root-only"
---

## Goal

An operator can make a connector action called with no session meet the rule a session's call meets.
A call through `/mcp` or a flow then cannot run a tool that a session would ask a person about every time.
The default keeps today's behaviour until Softov decides.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `rg "sessionlessActionTools" packages/sdk/src` - the action tools are added to the sessionless list after the check that refuses the other host tools.
- `rg "pendingCheck|toolReady" packages/sdk/src/host` - a question needs a session and a chat. No path asks the owner of a call that has neither.

### Runtime path

```
/mcp | toolsFor -> sessionlessTools -> sessionlessActionTools -> refusingWhereItAsks -> asksForTool | asksByEffect -> refuse or run
```

### Gaps

- A sessionless action tool skipped the `eligibleForAutoApproval` check that every other sessionless host tool meets.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Asking on every path is a setting, and its default keeps today's behaviour exactly | Softov, 2026-12-26: asking-on-every-path configurable, default unchanged pending Softov | 01 |
| The setting is `sessionlessActionAsks`, `run` or `refuse`, `run` by default | (defaulted: the two values that need no new machinery) | 01 |
| `refuse` refuses where `eligibleForAutoApproval` sets the tool `false`, or the action is `destructive` and not set `true` | (defaulted: the rule a session's question reads) | 01 |
| Under `managedRules: 'handed'` the call runs | [code://packages/sdk/src/host/tooling.ts#L3501](../../../../packages/sdk/src/host/tooling.ts#L3501) | 01 |
| `sessionlessActionAsks` is a root-only file key | (defaulted: it is a guardrail, as `eligibleForAutoApproval` is) | 01 |
| `ask-owner` is not built | (defaulted: no approval path exists for a call with no session; see *Resume state*) | - |

## Proposed architecture

- **Data flow** - `sessionlessTools` wraps each action tool with `refusingWhereItAsks` when the setting is `refuse`. The wrapper reads the rule at each call.
- **Layer responsibilities** - `packages/sdk`: the option and the check · `packages/server`: the config key.
- **Source-of-truth files** - [`code://packages/sdk/src/host/tooling.ts`](../../../../packages/sdk/src/host/tooling.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - The setting and the check](task-01-the-setting-and-the-check.md) | done | - |

## Risks and tradeoffs

- A refused call never reaches the connectors channel, so it has no audit record. The access line says it.
- Under the default, a flow or `/mcp` still runs a destructive action with nobody asked.

## Resume state

- **Done so far:** task 01, 2026-12-26. See [implemented.md](implemented.md).
- **Next action:** none; [host/20261226-1150](../../host/20261226-1150-one-list-of-what-waits-for-a-person/plan.md) answers both questions with `ask`, the default for a plugin's call.
- **Open questions:**
  1. Which default should `sessionlessActionAsks` have? - proposed: keep `run` until `ask-owner` exists, then make `ask-owner` the default. `refuse` breaks a flow that deletes today.
  2. Should there be an `ask-owner` value? - proposed: yes, on the machinery that the scheduled tool call adds.
     There the owner gets a notice, the call waits for an answer within a bound, and no answer fails the call.
     Nothing in the host asks the owner of a call with no session today, so it waits for that plan.
- **Watch out for:** the refusal runs before the channel, so the audit store does not see it.

## Final verification checklist

- [x] `packages/sdk/test/action-effects.test.ts` holds the default, `refuse` and `handed` cases.
- [x] `pnpm typecheck` and `pnpm build` pass.
