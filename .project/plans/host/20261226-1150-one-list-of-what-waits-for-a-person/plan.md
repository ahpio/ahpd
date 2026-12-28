---
title: One list of what waits for a person
domain: host
status: built
priority: high
created: 2026-12-26
revalidated: 2026-12-26
requires:
  - plans/host/20261226-0928-a-tool-call-runs-on-a-schedule/plan.md
  - plans/plugin/20261226-0914-an-action-asks-on-every-path/plan.md
changes:
  - specs/host-tools.md
  - specs/automations.md
  - specs/push-notifications.md
  - specs/people-roles-and-grants.md
refs:
  - git://c49d59e15 - the last commit that holds the brief this plan covers, `.project/briefs/one-list-of-what-waits-for-a-person.md`
  - "[code://packages/sdk/src/host/catalogue.ts#L2244-L2305](../../../../packages/sdk/src/host/catalogue.ts#L2244-L2305) - a session's `inputNeeded` entries, whose ids a session item keeps"
  - "[code://packages/sdk/src/host.ts#L1250-L1260](../../../../packages/sdk/src/host.ts#L1250-L1260) - where an entry is said, and where the list hears it"
  - "[code://packages/sdk/src/host/actions.ts#L100-L240](../../../../packages/sdk/src/host/actions.ts#L100-L240) - `applyDispatch`, the path an answer from the list takes for a session item"
  - "[code://packages/sdk/src/host/chatactions.ts#L2469-L2590](../../../../packages/sdk/src/host/chatactions.ts#L2469-L2590) - `chat/toolCallConfirmed`, which refuses a second answer and keeps a grant"
  - "[code://packages/sdk/src/host/pendingcheck.ts](../../../../packages/sdk/src/host/pendingcheck.ts) - the check that approves a waiting question a grant now covers"
  - "[code://packages/sdk/src/host/scheduledcalls.ts](../../../../packages/sdk/src/host/scheduledcalls.ts) - the wait that moves onto the list"
  - "[code://packages/sdk/src/host/tooling.ts#L3530-L3580](../../../../packages/sdk/src/host/tooling.ts#L3530-L3580) - `sessionlessTools` and `refusingWhereItAsks`, where a plugin call asks"
  - "[code://packages/sdk/src/plugins/plugins.ts#L1585-L1602](../../../../packages/sdk/src/plugins/plugins.ts#L1585-L1602) - `toolsForOwner`, the owner a plugin call acts for"
  - "[code://packages/flow/src/engine.ts#L456-L470](../../../../packages/flow/src/engine.ts#L456-L470) - a flow tool node's timeout, which a wait must not cut"
  - "[code://packages/push/src/plugin.ts](../../../../packages/push/src/plugin.ts) - the notices"
  - "[code://packages/sdk/src/access/users.ts#L30-L43](../../../../packages/sdk/src/access/users.ts#L30-L43) - the built-in roles that hold the new grant"
  - "[code://packages/sdk/src/host/gate.ts](../../../../packages/sdk/src/host/gate.ts) - `NEEDS`, the grant of each method"
---

## Goal

A person sees, in one list, every call and question on this host that waits for them, and answers each one once, from anywhere.
The list holds a session's tool confirmations and questions, and scheduled calls that ask at run time.
It also holds flow or plugin calls that a rule asks about.
A flow's call that a rule asks about now waits for its owner, silently, instead of running unasked.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `rg -n "inputNeededSet|inputNeededRemoved" packages/sdk/src` - the catalogue keeps one entry per confirmation and question, and `host.ts` raises an event per entry.
- `rg -n "toolsFor" packages` - only `@ahpd/flow` calls tools through `toolsFor`.
- `rg -n "x-ahpd/audit/list|broadcast\(ROOT" packages/sdk/src` - a list command is gated by `NEEDS`, and a root notification is sent per connection with `broadcast`.

### Runtime path

```
session: chat state -> syncSessionInputNeeded -> session/inputNeededSet -> approvals.put (same id)
scheduled call | plugin call that asks -> approvals.wait(seconds) -> item -> answer | late | withdrawn
x-ahpd/approvals/list -> the items the caller may answer
x-ahpd/approvals/answer -> session item: applyDispatch(chat/toolCallConfirmed | chat/inputCompleted) as the caller
                        -> other item: settle the wait
any change -> x-ahpd/approvals/changed on the root, per connection + `approval` event -> push
```

### Gaps

- Not found: a list of waiting items - searched `approval`, `pending` in `packages/sdk/src/host`.
- A flow's tool node times out after 30 seconds, which a wait for a person must not count.

## Answers

| What | Source | Task |
| --- | --- | --- |
| One host-wide list holds plugin and flow calls a rule asks about, scheduled calls that ask, and a session's tool approvals and questions | Softov, 2026-12-26: "One host-wide list of everything waiting for a person" | 01 |
| Each item shows its source, the tool and the connector, never secrets; a session item shows what its confirmation shows, no more | Softov, 2026-12-26: "Input values: show what a session's confirmation already shows, no more" | 01 |
| `/mcp` calls are not in the list; they run and are audited | Softov, 2026-12-26: "why we need to make a user of ahpd reply that call?" | 03 |
| One item per question with one id; a session's item is its `inputNeeded` entry, not a copy | Softov, 2026-12-26: "A session's approval in the list is the SAME item as in the chat, not a copy" | 01 |
| The first answer wins from anywhere; the item is withdrawn from the list, the session and push | Softov, 2026-12-26: "The first answer wins from anywhere" | 01 |
| An "always allow" answer resolves the other waiting items it covers | Softov, 2026-12-26: "An 'always allow' answer resolves other waiting items it covers" | 01, 02 |
| A scheduled call answered at run is not asked again | Softov, 2026-12-26: "A scheduled call already answered isn't asked again at run" | 02 |
| Push sends one notice per item, not one per place | Softov, 2026-12-26: "Push sends one notice per item, not one per place" | 04 |
| An item is seen and answered by the source's owner and by whoever can answer in that session today | Softov, 2026-12-26: "the source's owner, plus anyone who can answer in that session today" | 01 |
| A flow or plugin item's owner is the owner its `toolsFor` acts for: the conversation connector's owner, else the flow's owner; a connector the host owns makes it `root:<host>` | [code://packages/flow/src/plugin.ts#L306-L320](../../../../packages/flow/src/plugin.ts#L306-L320) | 03 |
| The grant is `approval:answer`, held by every built-in role | Softov, 2026-12-26: "A new grant ... ENABLED BY DEFAULT for every user" | 01 |
| A flow's customer gets no message while its call waits | Softov, 2026-12-26: "Flows wait silently" | 03 |
| A plugin call waits as a scheduled call does: 30 minutes by default, 24 hours at most, `0` fails at once | Softov, 2026-12-26: "Wait time per call as scheduled calls (default 30 min, max 24h, 0 fails at once)" | 03 |
| Scheduled calls wait on the shared list; `x-ahpd/answerScheduledCall` stays as an alias | Softov, 2026-12-26: "refactor scheduled calls onto the shared list rather than keeping two mechanisms" | 02 |
| `sessionlessActionAsks` is `ask`, `run` or `refuse`, `ask` by default, and applies to plugin calls; `/mcp` runs as today | Softov, 2026-12-26: "the setting gets a new value `ask` and it becomes the DEFAULT for flows/plugin calls; /mcp keeps running as today" | 03 |
| The list is served as `x-ahpd/approvals/list` and `x-ahpd/approvals/answer`, with `x-ahpd/approvals/changed` on the root | Softov, 2026-12-26: "list/answer through `x-ahpd/approvals/...` methods and a change event on the root channel" | 01 |
| An answer to a session item goes through the chat's dispatch path, as the person who answers | Softov, 2026-12-26: "the list answers through the same path a client's answer takes" | 01 |
| A session item is seen by whoever may send `chat/toolCallConfirmed` there: `chat:answer`, and the owner, a member or `session:others` | (defaulted: the gate `applyDispatch` already applies) | 01 |
| A sessionless item whose owner is not a person, `root:` or `plugin:`, is seen by a holder of `*:*` alone | (defaulted: the most closed answer; open point 1) | 01 |
| A flow item whose owner is the host or a plugin is answered by a holder of `*:*` | Softov, 2026-12-27: "anyone with *:* can answer." | 01 |
| A host's or a plugin's item reaches only the devices of a holder of `*:*` who turned watching on; [plan 20261228-0532](../../plugin/20261228-0532-a-person-watches-the-hosts-approvals/plan.md) builds it | Softov, 2026-12-28: "Who may watch: holders of `*:*` only", each person by their own switch, off by default | 04 |
| A sessionless item shows its tool, its connector and the input a session's confirmation of the same tool would show | Softov, 2026-12-27, asked whether the owner sees a call's input on an approval item: "maybe yes? can be changed latter?" | 01 |
| A plugin item offers Allow and Deny; a scheduled item also offers Always where the owner has a rules file and no managed rule asked | (defaulted: a plugin call asks only by the operator's ask-every-time rule, which a person cannot answer for good) | 02, 03 |
| Always on a scheduled item writes `Mcp(host/<tool>)` to the owner's own allow rules | (defaulted: the rule the scheduled call's check reads) | 02 |
| A second answer is refused with "already answered" for 10 minutes after the first | (defaulted: a client needs a clear refusal, and a bounded memory keeps it) | 01 |
| A scheduled call of a destructive action asks every time unless the operator names it `true` | [code://packages/sdk/src/host/permissions.ts#L80](../../../../packages/sdk/src/host/permissions.ts#L80) | 02 |
| A session keeps its one status notice; push adds no notice for a session item | (defaulted: one notice per item, and the status notice is the session's) | 04 |
| A notice already shown on a device is not taken back; the notice's data names the item so a client can drop it | (defaulted: neither transport takes a shown notice back; open point 3) | 04 |
| The wait of a plugin call is given per call as `ToolCallFacts.wait`, and a flow's tool node names it as `wait` | (defaulted: the scheduled call's per-call wait) | 03 |
| A flow's tool node timeout does not count the time its call waits for a person | (defaulted: the wait has its own bound) | 03 |

## Proposed architecture

- **Data flow** - a session's entry, a scheduled run and a plugin call each put one item in `Approvals`; an answer settles it once.
- **Event flow** - `x-ahpd/approvals/changed` on the root to each connection that may answer the item, and the `approval` event for plugins.
- **State flow** - the items are in memory, as the scheduled wait was; a restart ends every wait.
- **Layer responsibilities** - sdk: the list, the grant, the commands, the waits · flow: the node's `wait` and its timeout · push: the notices · server: the setting.
- **Source-of-truth files** - [`code://packages/sdk/src/host/approvals.ts`](../../../../packages/sdk/src/host/approvals.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - the list, its grant and its commands](task-01-the-list-its-grant-and-its-commands.md) | done | - |
| [02 - scheduled calls wait on the list](task-02-scheduled-calls-wait-on-the-list.md) | done | 01 |
| [03 - a plugin call asks its owner](task-03-a-plugin-call-asks-its-owner.md) | done | 01 |
| [04 - push tells each item once](task-04-push-tells-each-item-once.md) | done | 01 |
| [05 - specs and docs](task-05-specs-and-docs.md) | done | 02, 03, 04 |

## Risks and tradeoffs

- A flow that used to delete with nobody asked now waits for its owner - `sessionlessActionAsks: run` keeps the old behaviour.
- A wait is lost on a restart, and the call fails - the same as a scheduled call's wait before.
- A custom role in a users file does not hold `approval:answer` until it names it - the built-in roles do.

## Resume state

- **Done so far:** every task, 2026-12-26. See [implemented.md](implemented.md) and [deferred.md](deferred.md).
- **Next action:** Softov answers the open questions.
- **Open questions:**
  3. Should push take back a notice once its item is answered? - proposed: a client drops it on `x-ahpd/approvals/changed`; the host sends nothing more.
- **Watch out for:** an answer to a session item must take the chat's path, so the gate and the kept grant stay one.

## Final verification checklist

- [x] `pnpm test packages/sdk/test/approvals.test.ts` passes, with the double-asking cases.
- [x] `pnpm test packages/sdk/test/scheduled-tool-call.test.ts packages/sdk/test/action-effects.test.ts` passes.
- [x] `pnpm test packages/push packages/flow` passes.
- [x] `pnpm typecheck`, `pnpm build` and the full `pnpm test` pass.
