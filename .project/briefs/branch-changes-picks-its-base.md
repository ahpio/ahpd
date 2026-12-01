---
title: Branch Changes picks its base
created: 2026-12-01
refs:
  - git://da2af9b01 - the commit of ahpd the facts were checked at, origin/main after 0.16.0
  - git://9f04a0193e28 - the commit of VS Code main the reference facts were checked at
  - git://661626d0e72f - VS Code's 1.148.0 tag, checked for what a 1.148 window reads
  - git://dcc4381bf99f - VS Code's `list-base-branches` and `set-base-branch`, and the pen on the Branch row
  - git://4c114c231a94 - VS Code diffs Branch Changes against the recorded base exactly, and records it as a full ref
  - git://bed61d1c5fa2 - VS Code labels Branch Changes with its base; `vscode.branchChangesetBases` came and went in this one pull request
  - git://5341a336d5e3 - VS Code reuses the fingerprint's merge base and status for the diff
  - git://d208d7d2a09d - VS Code offers Commit on Branch Changes on the base branch with no outgoing commits
  - git://a1b8a0665acc - the same check, against the base ref
  - git://8d7e96a6795e - VS Code keeps Create PR on a branch that has no upstream
  - git://8746187c004f - VS Code keeps watching the working tree during a turn, without `.git/refs/agents`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentBaseBranchOperationMeta.ts#L11-L62 - the two operation ids, `vscode.baseBranchRef`, and the `data:application/json` answer
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostBaseBranchOperationProvider.ts#L39-L114 - where the two are offered, and what set records
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/state/sessionState.ts#L1346-L1354 - `baseBranchName` and `baseBranchRef` in the Git state
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostCommitOperationProvider.ts#L35-L45 - Commit on Uncommitted, and on Branch in the base branch case
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostCommitOperationProvider.ts#L76-L100 - `isOnBaseBranchWithoutOutgoingCommits`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostPullRequestOperationProvider.ts#L122-L126 - Sync in place of Create PR only for a branch with an upstream
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostFileMonitorService.ts#L22 - `.git/refs/agents` among the excluded paths
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/sessions/providers/agentHost/browser/agentHostBaseBranchSelection.ts#L25-L54 - the window shows the pen when a host offers both operations
  - "[code://packages/sdk/src/host/changesets.ts#L102-L127](../../packages/sdk/src/host/changesets.ts#L102-L127) - `baseOf` and `cutOf`, and the catalogue built from the cut commit"
  - "[code://packages/sdk/src/sessions/changes.ts#L1011-L1020](../../packages/sdk/src/sessions/changes.ts#L1011-L1020) - `mergeBaseOf`, which prefers `origin/<base>` over a local base"
  - "[code://packages/sdk/src/sessions/changes.ts#L1493-L1498](../../packages/sdk/src/sessions/changes.ts#L1493-L1498) - the Branch rows, from the merge base"
  - "[code://packages/sdk/src/sessions/changes.ts#L1544-L1552](../../packages/sdk/src/sessions/changes.ts#L1544-L1552) - Branch Changes, offered only where a base is given"
  - "[code://packages/sdk/src/sessions/changes.ts#L1857-L1880](../../packages/sdk/src/sessions/changes.ts#L1857-L1880) - the operations: Commit on Uncommitted only, Create PR on Uncommitted and Session"
  - "[code://packages/sdk/src/sessions/changes.ts#L2082-L2112](../../packages/sdk/src/sessions/changes.ts#L2082-L2112) - the watch on the Git directory, not the working tree"
  - "[code://packages/sdk/src/host/snapshots.ts#L500-L505](../../packages/sdk/src/host/snapshots.ts#L500-L505) - why ahpd keeps no recursive watcher on a folder"
  - "[code://packages/sdk/src/host/facts.ts#L130-L135](../../packages/sdk/src/host/facts.ts#L130-L135) - `baseBranchName`, the worktree's base where it has one"
  - "[code://packages/sdk/src/repo/git.ts#L144-L174](../../packages/sdk/src/repo/git.ts#L144-L174) - the Git facts of a folder: default branch, upstream, ahead and behind"
  - "[code://packages/sdk/src/types/sessions.ts#L68-L86](../../packages/sdk/src/types/sessions.ts#L68-L86) - `StoredWorktree`, with `base`, `branch` and `commit`"
  - "[code://packages/sdk/src/sessions/checkpoints.ts#L52-L55](../../packages/sdk/src/sessions/checkpoints.ts#L52-L55) - ahpd's checkpoints, under `refs/agents/`"
---

# Branch Changes picks its base

VS Code's Branch Changes now compares against a base the person picks, and against that base exactly.
It also offers Commit when the session works on its base branch, and it shows a file a command writes during a turn at once.
ahpd's Branch Changes compares against the commit a worktree was cut from, and offers no base to pick.
A file a command writes shows only at the turn's end, for most commands.
The goal is VS Code's behaviour on ahpd, so a window and ahpw can change the base and see the same diff.

## What others do

All facts are VS Code's at `9f04a0193e28`.

### The base is listed and set

- The Branch changeset offers `list-base-branches` and `set-base-branch`, in the `base-branch` group, on the changeset scope.
- `list-base-branches` answers a `followUp.content` with a `data:application/json,` URI. It holds `{refs, defaultRef?}`: every local and remote branch as a full ref, newest commit first, and the default.
- `set-base-branch` takes the full ref in `_meta['vscode.baseBranchRef']`. The ref must be one of the listed ones.
- The ref is recorded for the session, or for the chat that owns the changeset, and the Git state is read again.
- Both work during a turn, because they change only what the changes are compared against.
- A scope of several folders, a scope of one folder of the session, and a default chat outside the session folder do not offer them.
- The window shows a pen on the Branch row when a host offers both, from any host. The 1.148.0 tag does not have the two operations.

### The diff follows the recorded base

- Branch Changes, the review baseline and Create PR diff against the base as recorded. A recorded `main` is the local `main`, and `origin/main` is `origin/main`. A base that does not resolve falls back to `HEAD`.
- Commits ahead are counted against that ref.
- New sessions record the base as a full ref, worktree and folder sessions both.
- The Git state carries `baseBranchRef`, the full ref Branch Changes compares against. With no recorded base it is the default branch's remote-tracking branch, else the default branch.
- `baseBranchName` stays the branch name without its remote, for Create PR and Merge.
- The 1.148.0 tag names the same value `baseBranchFullName`, and the window labels the row "Branch → origin/main" from it.
- The session key `vscode.branchChangesetBases` was added and removed inside `bed61d1c5fa2`. Main does not have it.

### Commit and Create PR on Branch Changes

- Commit is offered on Branch Changes when the owner has one repository and works on its base branch with no outgoing commits.
- A local base qualifies when it is the checked-out branch. A remote base qualifies when it is the branch's upstream and nothing is outgoing.
- In that case the Branch diff is the uncommitted changes, so Commit commits what the row shows.
- A folder session hands Create PR over to Sync only when the branch has an upstream. A branch never pushed keeps Create PR, which publishes it.

### A file a command writes shows at once

- The changeset file monitor keeps its root watchers during a turn. Before, it released them and caught up at the turn's end.
- The watch excludes `.git/refs/agents`, where the host writes its checkpoints.
- A watcher that failed is tried again when a turn starts or ends.

## What ahpd has today

- Branch Changes is offered only where a base is given ([`code://packages/sdk/src/sessions/changes.ts#L1544-L1552`](../../packages/sdk/src/sessions/changes.ts#L1544-L1552)). The host gives one for a session in a worktree it made, and none for a session in a folder.
- The base given is the commit the worktree was cut from, or the base's name on an older record ([`code://packages/sdk/src/host/changesets.ts#L102-L127`](../../packages/sdk/src/host/changesets.ts#L102-L127)).
- [`code://packages/sdk/src/sessions/changes.ts#L1011-L1020`](../../packages/sdk/src/sessions/changes.ts#L1011-L1020) diffs from the merge base. For a base name it prefers `origin/<base>` over the local branch, which is what VS Code stopped doing.
- No file in `packages/` names `list-base-branches`, `set-base-branch`, `baseBranchRef` or `baseBranchFullName`.
- The Git state's `baseBranchName` is the worktree's base, else the default branch from `origin/HEAD` ([`code://packages/sdk/src/host/facts.ts#L130-L135`](../../packages/sdk/src/host/facts.ts#L130-L135), [`code://packages/sdk/src/repo/git.ts#L144-L174`](../../packages/sdk/src/repo/git.ts#L144-L174)).
- A worktree record can have no `branch`, when the session continued its base ([`code://packages/sdk/src/types/sessions.ts#L68-L86`](../../packages/sdk/src/types/sessions.ts#L68-L86)). Such a session works on its base branch.
- Commit is offered on Uncommitted only. Create PR is offered on Uncommitted and Session, while the working tree has changes ([`code://packages/sdk/src/sessions/changes.ts#L1857-L1880`](../../packages/sdk/src/sessions/changes.ts#L1857-L1880)).
- ahpd watches the Git directory, for the index, `HEAD` and the refs, and not the working tree ([`code://packages/sdk/src/sessions/changes.ts#L2082-L2112`](../../packages/sdk/src/sessions/changes.ts#L2082-L2112)).
- [`code://packages/sdk/src/host/snapshots.ts#L500-L505`](../../packages/sdk/src/host/snapshots.ts#L500-L505) says why there is no recursive watcher: it costs an inotify handle per folder.
- During a turn ahpd reads a folder again after these events:
  - a tool call whose result names a file edit, and an edit the agent reports;
  - a command of the host's own shell when it ends;
  - a write through the host's resources;
  - the end of the turn.
- ahpd writes its checkpoints under `refs/agents/` ([`code://packages/sdk/src/sessions/checkpoints.ts#L52-L55`](../../packages/sdk/src/sessions/checkpoints.ts#L52-L55)).

## Who writes

- The fork's `beorn/main` changes `changes.ts` and `changesets.ts`. Its commit `d17130bbf` removes the per-turn Git checkpoint capture, and `535303cf5` holds the baseline as a tree with no ref. ahpd does not have either.
- Plan `host/20261124-0942-a-changeset-file-says-it-is-being-edited` is built and waits for review. It changes `changes.ts`.
- The brief *A chat's folders change, and each folder has its own Git* gives each folder its own Branch changeset. VS Code offers no base change on such a scope.
- The brief *The Working Set keeps and undoes an agent's edits* adds a changeset to `changes.ts`.
- ahpw has no base branch picker. It would use the two operations.

## The change

- The Branch changeset offers `list-base-branches` and `set-base-branch` in VS Code's ids and shapes, also during a turn.
  - They are not offered on a scope of several folders.
  - `list-base-branches` answers the full refs of every local and remote branch, and the default.
  - `set-base-branch` records the chosen full ref with the session, or with the chat that owns the changeset, and keeps it across a restart.
- A base set this way is what Branch Changes, its review baseline and Create PR diff against, exactly as recorded. A local base stays local, and a remote base stays remote.
- A setting picks the default base when no base is set (Softov, 2026-12-01):
  - `ref`: the recorded base ref, as VS Code;
  - `cut`: the commit the worktree was cut from, as ahpd today.
- The default is `ref` (Softov, 2026-12-01).
- The Git state carries `baseBranchRef`, the full ref Branch Changes compares against, as VS Code main names it.
- Branch Changes offers Commit when the session works on its base branch with no outgoing commits, as VS Code does (Softov, 2026-11-30).
  - In ahpd today this is a worktree session that continued its base.
- Create PR stays offered on a branch that has no upstream.
- A file a command writes during a turn shows in the changesets before the turn ends.
- ahpd's own checkpoint refs under `refs/agents/` do not cause a re-read.
- A window from VS Code main uses the base operations against ahpd. A 1.148 window does not have them. ahpw can use them once it has a picker.

## Questions for the plan

- The plan must ask Softov whether ahpd also sends `baseBranchFullName`, which a 1.148 window reads.
- The plan must ask Softov whether the working tree is watched or polled during a turn.
- The plan must ask Softov whether a session in a folder gets Branch Changes.

## Open points

- Not checked: whether a 1.148 window shows the base in its label from `baseBranchName` when `baseBranchFullName` is absent.
- Not checked: how the fork's `d17130bbf` changes the Session and turn rows that a working tree watch would refresh.
