---
title: Agent Merge counts the checks that matter
created: 2026-12-01
refs:
  - git://da2af9b01 - ahpd main when the facts were checked, release 0.16.0 and later merges
  - git://9f04a0193e28 - VS Code main when the facts were checked
  - "git://3db55542a238 - VS Code: jobs behind required checks count, every check counts when none is required, reruns, polling and single sign-on"
  - "git://72d200ac14e8 - VS Code: unread check suites keep the checks pending, and the required-contexts cache keeps the branch's case"
  - "git://12cf3eeb3787 - VS Code: a single sign-on refusal does not ask clients to sign in again"
  - "git://dfa9f06b739f - VS Code: the session summary names what a system turn does"
  - "git://e443c4ad7dc6 - VS Code: an Agent Merge repair reads \"Agent Merge: Fixing CI...\""
  - "[code://packages/sdk/src/host/agentmerge.ts#L200-L222](../../packages/sdk/src/host/agentmerge.ts#L200-L222) - `classifyChecks`, which counts only the checks marked required"
  - "[code://packages/sdk/src/host/agentmerge.ts#L347-L362](../../packages/sdk/src/host/agentmerge.ts#L347-L362) - the merge gate, which accepts `UNSTABLE`"
  - "[code://packages/sdk/src/host/agentmerge.ts#L607-L636](../../packages/sdk/src/host/agentmerge.ts#L607-L636) - a tick: no pull request returns at once, and a refused read is a log line"
  - "[code://packages/sdk/src/host/agentmerge.ts#L1051-L1066](../../packages/sdk/src/host/agentmerge.ts#L1051-L1066) - a rerun of a running workflow answers `deferred` and keeps nothing"
  - "[code://packages/sdk/src/tools/agentmerge.ts#L80](../../packages/sdk/src/tools/agentmerge.ts#L80) - the rerun tool tells the agent that Agent Merge runs a deferred rerun later"
  - "[code://packages/sdk/src/repo/github.ts#L475-L525](../../packages/sdk/src/repo/github.ts#L475-L525) - `checksIn`: branch protection only, the first 100 check runs, no check suites"
  - "[code://packages/sdk/src/repo/github.ts#L287-L300](../../packages/sdk/src/repo/github.ts#L287-L300) - `readByApi`: a 404 is nothing, any other refusal an error with no header read"
  - "[code://packages/sdk/src/host/catalogue.ts#L635-L665](../../packages/sdk/src/host/catalogue.ts#L635-L665) - a session's activity is its driving chat's, with no system turn label"
  - "[code://packages/sdk/src/host/wakes.ts#L114-L119](../../packages/sdk/src/host/wakes.ts#L114-L119) - a repair turn's message is a `systemNotification`, with no Agent Merge mark"
  - "[code://UPSTREAM.md#L45-L54](../../UPSTREAM.md#L45-L54) - Pass 8, *Agent Merge*, the five open boxes"
  - "[briefs/artifact-integrations.md](artifact-integrations.md) - integrations carry Agent Merge later; this fix goes first"
  - "https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/common/pullRequestRequiredChecks.ts#L183-L231 - `classifyRequiredPullRequestChecks`: required checks, the jobs they wait for, or every check"
  - "https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/agentMerge.ts#L1249-L1270 - `classifyAgentMergeRequiredChecks`: unread suites keep the checks pending"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/common/pullRequestQueryService.ts#L465-L512 - required checks from branch protection and rulesets
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentMergeController.ts#L1228-L1253 - deferred reruns kept, pruned and run later
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentMergeController.ts#L2054-L2075 - the notice for single sign-on and for a branch with no pull request
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/common/githubTransport.ts#L1255-L1285 - `X-GitHub-SSO` read from a refused request
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/systemTurnActivity.ts#L31-L63 - the activity label of an Agent Merge turn
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostStateManager.ts#L3495-L3504 - the label is derived where the session summary is made
---

# Agent Merge counts the checks that matter

Softov wants Agent Merge to stop merging over failing checks.
On a repository whose base branch requires no check, ahpd's Agent Merge counts no check at all.
With `mergePullRequest` at `always` or `ifUnchanged`, it then merges a pull request with red checks.
This brief brings ahpd's check reading to VS Code's since `3db55542a238` and `72d200ac14e8`.
It also names a repair turn in the session's activity.
Artifact integrations take over Agent Merge later, as [artifact-integrations.md](artifact-integrations.md) says, and this fix goes first.

## What others do

VS Code main at `9f04a0193e28` classifies checks in one function that every pull request surface uses.

| Case | What VS Code does |
| --- | --- |
| The base requires no check | Every check counts, and so does a check suite that has not reported a check yet. |
| A required check has not finished | The required check counts, and so does every job it lists in `needs:`, so a failed job counts before the aggregate gate exists. |
| A required check has finished | Its own result decides, since an aggregate gate may tolerate a failed job. |
| A required check never reported | It is pending. |
| Every check counts and GitHub refused to list the check suites | The checks stay pending: Agent Merge does not merge or mark ready, and still repairs the known failures. |

- The required checks come from the base branch's protection and its rulesets, and from the workflow files that report them.
- The protection is read from `branches/<base>`, which GitHub also answers for a collaborator without admin rights.
- The cache of required contexts keeps the branch name's case (`72d200ac14e8`).
- A rerun of a workflow that still runs is kept, and the watch runs it when the attempt ends.
  It runs only while CI repair is on and the head is unchanged.
- A deferred rerun is kept when the gate that waits for the deferred jobs reports their failure.
- The watch reads again sooner while a required check has not reported, and reads again which checks count after a rerun changes them.
- A refused request keeps the page that GitHub names in `X-GitHub-SSO`.
- Agent Merge posts a notice that links that page when single sign-on blocks it.
  It posts a new link once the old one expires after an hour.
- A single sign-on refusal does not ask clients to sign in again (`12cf3eeb3787`).
- Agent Merge says when no pull request turns up for its branch after five minutes.
- While a repair turn runs, the session summary's `activity` reads "Agent Merge: Fixing CI...", "Agent Merge: Addressing Comments..." or "Agent Merge: Updating Branch...".
- A turn with more than one repair reads "Agent Merge: Fixing Pull Request...".
- Activity that the agent reports itself wins over the label.
- VS Code finds the turn by the `vscode.chat.agentMerge` mark in the message's `_meta`.
- `autoMarkReadyIgnoredChecks` applies to Agent Merge's ready-for-review readiness, which waits for artifact integrations, as Pass 8 says.

## What ahpd has today

- `classifyChecks` counts only the checks with `required === true` ([`code://packages/sdk/src/host/agentmerge.ts#L200-L222`](../../packages/sdk/src/host/agentmerge.ts#L200-L222)).
- `checksIn` reads the required contexts from `branches/<base>/protection/required_status_checks` only ([`code://packages/sdk/src/repo/github.ts#L475-L525`](../../packages/sdk/src/repo/github.ts#L475-L525)).
- A branch with no protection answers 404, which reads as nothing, so every check is `required: false`.
- `checksIn` reads no rulesets, no workflow `needs:` and no check suites, and only the first 100 check runs.
- The merge gate needs no failed and no pending counted check, and accepts `UNSTABLE` ([`code://packages/sdk/src/host/agentmerge.ts#L347-L362`](../../packages/sdk/src/host/agentmerge.ts#L347-L362)).
- So on a base that requires nothing, a red pull request passes the gate.
- A rerun of a running workflow answers `deferred`, and Agent Merge keeps nothing to run later ([`code://packages/sdk/src/host/agentmerge.ts#L1051-L1066`](../../packages/sdk/src/host/agentmerge.ts#L1051-L1066)).
- The rerun tool still tells the agent that Agent Merge defers the rerun until the attempt finishes ([`code://packages/sdk/src/tools/agentmerge.ts#L80`](../../packages/sdk/src/tools/agentmerge.ts#L80)).
- The watch reads every 60 seconds, the `BACKSTOP`, with no sooner read.
- A refused GitHub read throws "GitHub answered 403", and no header is read ([`code://packages/sdk/src/repo/github.ts#L287-L300`](../../packages/sdk/src/repo/github.ts#L287-L300)).
- A tick that finds no pull request returns, and a refused read is a warning in the host log ([`code://packages/sdk/src/host/agentmerge.ts#L607-L636`](../../packages/sdk/src/host/agentmerge.ts#L607-L636)).
- A session's `activity` is the activity of the chat that drives it, with no system turn label ([`code://packages/sdk/src/host/catalogue.ts#L635-L665`](../../packages/sdk/src/host/catalogue.ts#L635-L665)).
- A repair turn's message has origin `systemNotification` and no `_meta` mark ([`code://packages/sdk/src/host/wakes.ts#L114-L119`](../../packages/sdk/src/host/wakes.ts#L114-L119)).
- The five Pass 8 boxes of *Agent Merge* are open ([`code://UPSTREAM.md#L45-L54`](../../UPSTREAM.md#L45-L54)).

## Who writes

- `packages/sdk/src/host/agentmerge.ts`, `packages/sdk/src/repo/github.ts` and `packages/sdk/src/tools/agentmerge.ts`: no branch on `origin`, `maycxc` or `beorn`, no worktree and no open plan changes them.
- `packages/sdk/src/host/catalogue.ts`: `beorn/main` changes 228 lines, none in `aggregateChatSummaries`.
- `packages/sdk/src/host/catalogue.ts`: `host/20261124-0944-a-chat-runs-on-an-agent-of-its-own` is built and waits for review.
- [artifact-integrations.md](artifact-integrations.md) lists the same activity labels for the pull request integration.
  The Agent Merge label is this brief's.

## The change

- When the base branch requires no check, every check counts, a check suite that has not reported included.
- The required checks come from branch protection and rulesets, and from the `needs:` of the workflows that report them.
- While a required check has not finished, the jobs it waits for count.
- A required check that never reported is pending.
- When every check counts and GitHub refuses to list the check suites, the checks stay pending, and the known failures are still repaired.
- A rerun that Agent Merge defers is kept, and Agent Merge runs it when the attempt ends.
  It runs only while CI repair is on and the head is unchanged.
- The watch reads sooner while a required check has not reported.
- A refused GitHub read keeps the page in `X-GitHub-SSO`, and Agent Merge posts a notice that links it, again after it expires.
- A single sign-on refusal does not ask a client to sign in again.
- Agent Merge says when no pull request turns up for its branch.
- While a repair turn runs, the session summary's `activity` names it, in VS Code's words, unless the agent reports its own.
- The check fix goes first, and artifact integrations carry Agent Merge later (Softov, 2026-11-30).

## Open points

- Not checked: whether a `gh` read, the route with no token, can return the `X-GitHub-SSO` header.
- Not checked: the interval VS Code uses for the sooner read.
- Not checked: whether a person without admin rights gets 404 or 403 from ahpd's `protection/required_status_checks` read.
  A 404 counts no check, and a 403 keeps the watch waiting.
