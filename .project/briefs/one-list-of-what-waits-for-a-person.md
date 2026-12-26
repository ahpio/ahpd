---
title: One list of what waits for a person
created: 2026-12-26
refs:
  - git://5d7fd6d2a - the commit of this repository the facts were checked at
  - "[code://packages/sdk/src/host/catalogue.ts#L2244-L2305](../../packages/sdk/src/host/catalogue.ts#L2244-L2305) - `inputNeededOf` and `syncSessionInputNeeded`: a session's entries for each tool confirmation and each question, with one id each"
  - "[code://packages/sdk/src/host.ts#L1250-L1260](../../packages/sdk/src/host.ts#L1250-L1260) - the `input_needed_set` and `input_needed_removed` events, raised as each entry is said"
  - "[code://packages/sdk/src/host/chatactions.ts#L2469-L2590](../../packages/sdk/src/host/chatactions.ts#L2469-L2590) - `chat/toolCallConfirmed`: the check that the call waits, Allow All, `session.confirm`, the kept grant and `pendingCheck.run`"
  - "[code://packages/sdk/src/host/actions.ts#L100-L240](../../packages/sdk/src/host/actions.ts#L100-L240) - `applyDispatch`: the gate a client's answer meets, `chat:answer` and the session's owner, members or `session:others`"
  - "[code://packages/sdk/src/host/pendingcheck.ts](../../packages/sdk/src/host/pendingcheck.ts) - the check that approves a waiting session question that a new grant covers"
  - "[code://packages/sdk/src/host/scheduledcalls.ts](../../packages/sdk/src/host/scheduledcalls.ts) - the scheduled call's rules, wait, `answer` and `scheduled_call` event"
  - "[code://packages/sdk/src/host/tooling.ts#L3530-L3580](../../packages/sdk/src/host/tooling.ts#L3530-L3580) - `sessionlessTools` and `refusingWhereItAsks`, `run` or `refuse`"
  - "[code://packages/sdk/src/plugins/plugins.ts#L1585-L1602](../../packages/sdk/src/plugins/plugins.ts#L1585-L1602) - `toolsForOwner`: a plugin's tools act for the owner it names, `via: 'plugin'`"
  - "[code://packages/flow/src/plugin.ts#L306-L320](../../packages/flow/src/plugin.ts#L306-L320) - a flow's tools act for its conversation connector's owner, else the flow's owner, else the flow plugin"
  - "[code://packages/flow/src/engine.ts#L456-L470](../../packages/flow/src/engine.ts#L456-L470) - a flow's tool node times out after 30 seconds by default"
  - "[code://packages/push/src/plugin.ts#L362-L385](../../packages/push/src/plugin.ts#L362-L385) - push tells a scheduled call's owner on `scheduled_call`"
  - "[code://packages/sdk/src/access/users.ts#L30-L43](../../packages/sdk/src/access/users.ts#L30-L43) - the built-in roles, where a grant every person holds is given"
---

# One list of what waits for a person

Softov wants one host-wide list of every call and question that waits for a person.
It holds a session's tool confirmations and questions, scheduled calls that ask, and flow or plugin calls that a rule asks about.
A person answers from the list, the chat or a push action, and the first answer wins everywhere.
A flow's call then waits for its owner instead of running or being refused, which makes `ask` the default for plugin calls.

## What others do

- VS Code's agent host mirrors each chat's blockers as the session's `inputNeeded` entries.
  This host copies it at [`code://packages/sdk/src/host/catalogue.ts`](../../packages/sdk/src/host/catalogue.ts#L2244-L2257), with the VS Code commit linked there.
  An entry is the chat's question, not a copy, and it goes when the chat's request resolves.
- GitHub's environment reviews and Slack's approval workflows were not checked for this brief.

## What ahpd has today

- A session's tool confirmation and question are each an `inputNeeded` entry with one id, `toolConfirmation:<chat>:<turn>:<call>` or `chatInput:<chat>:<request>`, kept in step with the chat's state.
- A client answers a confirmation with `chat/toolCallConfirmed` and a question with `chat/inputCompleted`; a second answer is refused because the call no longer waits.
- An answer that keeps a grant runs `pendingCheck.run`, which approves every other waiting session question the grant now covers.
- A scheduled call that asks waits in a map of its own, and only its owner answers it with `x-ahpd/answerScheduledCall`.
  Push tells the owner on `scheduled_call`.
- A connector action with no session runs or is refused by `sessionlessActionAsks`, the same at `/mcp` and through `toolsFor`.
- No list of waiting items exists, and no grant names one.

## Who writes

- Another session builds `audit:self` in `packages/sdk/src/access/users.ts` and the audit files. This change adds one subject, one table entry and the grant to the built-in roles there.
  The two role lines then conflict in a merge, which is a small fix.
- `feat/instagram-follow` changes `packages/sdk/src/connectors/channel.ts` and the server's sign-in. This change touches neither.

## The change

- The host keeps one list of waiting items, each with one id, its source, its tool and connector, and its owner.
- A session's item is its `inputNeeded` entry; an answer from the list goes through the chat's own dispatch path as the person who answers.
- Scheduled calls and plugin calls wait on the list with the scheduled call's wait.
- `approval:answer` lists and answers items; every built-in role holds it.
- `sessionlessActionAsks` takes `ask`, the default, for plugin calls; `/mcp` runs as today.
- Push sends one notice per sessionless item, and a session keeps its one status notice.
