---
title: A tool call runs on a schedule
domain: host
status: built
priority: high
created: 2026-12-26
revalidated: 2026-12-26
changes:
  - specs/automations.md
  - specs/host-tools.md
refs:
  - git://64aee3813 - the commit the brief that asks for this change was written at, `.project/briefs/an-instagram-connector.md`, *A scheduled tool call*
  - "[code://packages/sdk/src/host/scheduledcalls.ts](../../../../packages/sdk/src/host/scheduledcalls.ts) - the schedule, the rules at run time, the wait and the answer"
  - "[code://packages/sdk/src/automations/calls.ts](../../../../packages/sdk/src/automations/calls.ts) - `_meta.ahpd.call`, its check, its default and its limit"
  - "[code://packages/sdk/src/tools/scheduledcalls.ts](../../../../packages/sdk/src/tools/scheduledcalls.ts) - the three tools an agent schedules, lists and cancels with"
  - "[code://packages/sdk/src/host/automations.ts#L1151-L1157](../../../../packages/sdk/src/host/automations.ts#L1151-L1157) - `beginAutomation`, which hands a scheduled call's run over and makes no session"
  - "[code://packages/sdk/src/automations/automations.ts#L1031-L1041](../../../../packages/sdk/src/automations/automations.ts#L1031-L1041) - the store records no session for a run whose start answers an empty string"
  - "[code://packages/sdk/src/host/tooling.ts#L3467](../../../../packages/sdk/src/host/tooling.ts#L3467) - `sessionlessTools`, the door a run calls the tool through, where `answered` skips the ask-every-time refusal"
  - "[code://packages/sdk/src/host/permissions.ts#L63](../../../../packages/sdk/src/host/permissions.ts#L63) - `asksForTool`, the operator's ask-every-time rule, reused"
  - "[code://packages/sdk/src/access/personrules.ts#L62](../../../../packages/sdk/src/access/personrules.ts#L62) - `filePersonRules`, the owner's own rules, read as a session's question reads them"
  - "[code://packages/sdk/src/host/vscodemethods.ts#L1359](../../../../packages/sdk/src/host/vscodemethods.ts#L1359) - `x-ahpd/answerScheduledCall`, the owner's answer"
  - "[code://packages/push/src/plugin.ts](../../../../packages/push/src/plugin.ts) - the push plugin tells the owner's devices on `scheduled_call`"
  - "[code://packages/sdk/src/tools/session.ts#L1691-L1720](../../../../packages/sdk/src/tools/session.ts#L1691-L1720) - `schedule_wakeup`, the pattern for a tool that acts later as the turn's sender"
---

## Goal

An agent asks the host to call one host tool later, at one time or on a cron schedule, with a fixed input.
The call runs as the person who scheduled it, with no session, under the permission rules as they stand when it runs.
Where the rules ask, the owner is notified and the call waits for their answer, for as long as the agent said.
The owner is told the outcome, can list and cancel the calls, and a call survives a restart.
The feature is generic: it has no Instagram word, and a scheduled Instagram post is one use of it.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `rg -n "schedule_wakeup|scheduleWake" packages/sdk/src` - a wake is kept on one chat's record and begins a turn; it has no listing and no cancel from outside the chat.
- `rg -n "oneTime|kind: 'schedule'" packages/sdk/src packages/server/src` - the automation store keeps, fires and catches up one-time and cron triggers, and lists and removes each automation.
- `rg -n "eligibleForAutoApproval|asksForTool" packages/sdk/src/host` - a sessionless call refuses a tool the operator says asks every time, at `tooling.ts` `sessionlessTools`.
- `rg -n "personRulesOf|permissionRulesOf" packages/sdk/src/host` - a session's question reads the session's rules, the owner's and the host's.

### Runtime path

```
schedule_tool_call (in a turn) -> ScheduledCallsAt.schedule -> AutomationStore.create (oneTime or schedule trigger, _meta.ahpd.call)
store clock or Run -> beginAutomation -> ScheduledCalls.begin -> rules: deny | allow | ask
ask -> note ahpd.call asking + scheduled_call event -> push plugin -> owner -> x-ahpd/answerScheduledCall
allow -> sessionlessTools(owner).run(input) -> store.settle completed | failed -> scheduled_call event
```

### Gaps

- Not found: a way to ask a person about a call with no session - searched `ask`, `confirmation`, `pendingCheck` in `packages/sdk/src/host`. The run's notes, an event and one command fill it.
- Not found: an audit of a call - lane A's branch `feat/instagram-host` adds the audit port. A run calls the tool through `sessionlessTools(...).run`, the normal path, so that audit catches it with no code here.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A scheduled call's wait is set per call by the agent | Softov, 2026-12-26: "scheduled call wait set per call" | 01 |
| The wait is 30 minutes by default and 24 hours at most | Softov, 2026-12-26: "default 30 min, max 24h" | 01 |
| A wait of `0` fails the call at once where it would ask | Softov, 2026-12-26: "0 fails at once" | 01 |
| The owner is notified of an ask and of the outcome | Softov, 2026-12-26: "owner notified" | 01 |
| A scheduled call is an automation with `_meta.ahpd.call`, so the automation store keeps, fires, lists and removes it | (defaulted: reuse the automation store and its triggers, as the brief's *Changes to ahpd* says) | 01 |
| A run calls the tool through `sessionlessTools`, as the owner, with no session | (defaulted: the brief says "run as the automation's owner with no session") | 01 |
| A call no rule names asks at run time; only an allow rule or Allow All runs it unattended | (defaulted: the conservative reading of "same permission rules"; open point 1) | 01 |
| The tool must be one this chat has now and one that runs with no session | (defaulted: a schedule gives no more reach than the session had) | 01 |
| A connector alias is kept as the connector's id at schedule time | (defaulted: the session's binding is the reach the scheduler had) | 01 |
| Only the call's owner answers it, with `x-ahpd/answerScheduledCall`, under `automation:run` | (defaulted: the answer is the owner's own run going ahead) | 01 |
| The notice names the tool and never its input, answer or error | (defaulted: a notice sits on a lock screen, as the push plugin's README says) | 01 |
| The agent tools ask `automation:create`, `automation:list` and `automation:remove` | (defaulted: the grants a client's automation commands ask) | 01 |
| A call a client writes into a definition is allowed, and gets the checks `schedule_tool_call` gets, for the automation's owner | Softov, 2026-12-27: "3 - ok", to the review finding that a raw create or update skipped them | 02 |
| A write that adds or changes a call needs `mcp:call`, the grant a call with no session needs at `/mcp` | (defaulted: `schedule_tool_call` reaches a call with no session through a session; a written call has none, so it asks what `/mcp` asks) | 02 |
| An update that adds or changes a call is refused when the writer is not the automation's owner, root included; the rest of the automation stays editable | (defaulted: the call runs as the owner, and a check as the owner would still let another person pick what runs as them) | 02 |
| A written connector action names `connector` by its id, and one the owner may run the action on now; a missing `connector` is refused, not filled in | (defaulted: a written call has no session to read an alias from, and the id keeps the call on one connector) | 02 |
| An update that leaves the call as it was is not checked again | (defaulted: a rename by a colleague is not a new call) | 02 |

## Proposed architecture

- **Data flow** - the agent's input becomes an automation definition; a run reads it, reads the rules, and calls the tool with the kept input.
- **Event flow** - `scheduled_call` is raised on `asking`, `completed` and `failed`; the push plugin tells the owner's devices.
- **State flow** - the store keeps the definition, the triggers and the run's lifecycle. The wait is in memory, and a restart fails the run.
- **Layer responsibilities** - sdk: the call, the rules, the wait, the tools and the event · push: the notice · server: nothing new.
- **Source-of-truth files** - [`code://packages/sdk/src/host/scheduledcalls.ts`](../../../../packages/sdk/src/host/scheduledcalls.ts), [`code://packages/sdk/src/automations/calls.ts`](../../../../packages/sdk/src/automations/calls.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a scheduled call runs as its owner](task-01-a-scheduled-call-runs-as-its-owner.md) | done | - |
| [02 - a call a client writes gets the checks of a schedule](task-02-a-written-call-gets-the-checks.md) | done | 01 |

## Risks and tradeoffs

- A call no rule names asks when nobody may be awake - an allow rule or a longer wait fixes it; open point 1.
- A wait that a restart cuts is lost, and the run fails as interrupted - the wait is in memory only; open point 3.
- A one-time call missed while the daemon was down runs once when it starts, late - the store's catch-up rule; open point 4.
- Lane A edits `tooling.ts`, where this plan adds one condition and one property - a merge keeps both.
  Lane A's ask on every path has to let `caller.answered` skip its ask.

## Resume state

- **Done so far:** task 01, 2026-12-26; task 02, 2026-12-27.
- **Next action:** none; the open points wait for Softov.
- **Open questions:**
  1. A call that no rule names: ask the owner at run time, or run it because the person approved the schedule? - proposed: ask, as built.
  2. Who may answer an ask: the owner alone, or also a person who holds `automation:run` on the owner's team? - proposed: the owner alone, as built.
  3. Should a wait survive a restart, kept in the run's notes and taken up again? - proposed: no for now, as built.
  4. A one-time call that the daemon missed: run it late on start, or skip it? - proposed: run it late, the store's default.
- **Watch out for:** `sessionlessActionTools` are added after the ask-every-time check in `sessionlessTools`, so this plan's own `decide` reads that rule for every tool.

## Final verification checklist

- [x] `pnpm test packages/sdk/test/scheduled-tool-call.test.ts` passes.
- [x] `pnpm test packages/push/test/plugin.test.ts` passes.
- [x] `pnpm typecheck` and `pnpm build` pass.
