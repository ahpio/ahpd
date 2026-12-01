---
title: Worktrees do not get stuck
created: 2026-12-01
refs:
  - git://da2af9b01 - ahpd main when the facts were checked, release 0.16.0 and later merges
  - git://9f04a0193e28 - VS Code main when the facts were checked
  - "git://607361057dcc - VS Code: the commit that keeps work when a session is archived is never signed"
  - "git://24296c920f17 - VS Code: the commit that keeps work before a forced removal falls back to a host identity"
  - "git://4ae03815ed94 - VS Code: `git worktree add` runs again without git-lfs, and LFS files stay pointer files"
  - "git://db2ec13388e7 - VS Code: plain messages for known `git worktree add` failures"
  - "[code://packages/sdk/src/repo/worktrees.ts#L47-L57](../../packages/sdk/src/repo/worktrees.ts#L47-L57) - `git`: a failure's message is git's whole stderr"
  - "[code://packages/sdk/src/repo/worktrees.ts#L205-L224](../../packages/sdk/src/repo/worktrees.ts#L205-L224) - `create` runs `git worktree add` once"
  - "[code://packages/sdk/src/repo/worktrees.ts#L316-L324](../../packages/sdk/src/repo/worktrees.ts#L316-L324) - `commit` runs `git commit --quiet -m` with the person's config"
  - "[code://packages/sdk/src/host/lifecycle.ts#L1700-L1708](../../packages/sdk/src/host/lifecycle.ts#L1700-L1708) - `cutTree` calls `create`, and a failure ends the session's start"
  - "[code://packages/sdk/src/host/lifecycle.ts#L1917-L1923](../../packages/sdk/src/host/lifecycle.ts#L1917-L1923) - an archived session's dirty tree is committed, and a failed commit keeps the tree"
  - "[code://packages/sdk/src/host/lifecycle.ts#L1957-L1965](../../packages/sdk/src/host/lifecycle.ts#L1957-L1965) - a managed tree is committed the same way"
  - "[code://packages/sdk/src/host/vscodemethods.ts#L622-L633](../../packages/sdk/src/host/vscodemethods.ts#L622-L633) - the worktree cleanup method commits the same way"
  - "[plans/host/20261129-1021-a-remote-base-is-fetched-before-the-cut/plan.md](../plans/host/20261129-1021-a-remote-base-is-fetched-before-the-cut/plan.md) - planned, changes `cutTree` and the `Worktrees` port"
  - "https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/worktreeIsolation.ts#L1897 - the archive commit, with `noVerify` and `signCommit: false`"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostGitService.ts#L869-L885 - `commit`, which adds `--no-gpg-sign` and `--no-verify`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostGitService.ts#L650-L675 - the commit before a forced removal, retried with the host identity
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostGitService.ts#L1573-L1587 - the host identity, `VS Code` at `vscode@localhost`
  - "https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostGitService.ts#L462-L493 - `_runWorktreeAdd`: the retry without the LFS filter"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostGitService.ts#L2441-L2481 - the git-lfs test, and the plain messages for known failures
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/worktreeIsolation.ts#L334-L349 - the `worktreeGitLfsUnavailable` notice
---

# Worktrees do not get stuck

Softov wants a worktree session to start and to be removed without a person fixing git by hand.
Today ahpd's archive commit runs with the person's signing config, which in VS Code asked for a passphrase per archived session.
It also fails when git has no identity.
A failed commit leaves the worktree on disk.
A repository that needs git-lfs on a machine without it fails `git worktree add`, so the session does not start.
VS Code fixed each of these after 0.16.

## What others do

VS Code main at `9f04a0193e28`:

| Case | Commit | What VS Code does |
| --- | --- | --- |
| The archive commit | `607361057dcc` | The commit that keeps uncommitted work when a session is archived runs with `--no-gpg-sign` and `--no-verify`. |
| The commit before a forced removal | `24296c920f17` | It runs with the person's identity first. When that fails, such as with no `user.email`, it runs again as `VS Code` at `vscode@localhost`. |
| git-lfs missing | `4ae03815ed94` | When `git worktree add` fails because git-lfs cannot run, it runs again with the LFS filter off. LFS files stay pointer files, and the session starts. |
| The notice | `4ae03815ed94` | The chat gets a `worktreeGitLfsUnavailable` system notification, and the agent gets an instruction about pointer files. |
| Known failures | `db2ec13388e7` | A path too long, a missing git-lfs and a lock file left by another git process each get a plain message. |

- The commit before a forced removal writes the work to `refs/vscode-preserved-worktrees/<uuid>`, not to the branch.
- On Windows, the message for a long path names `core.longpaths`.
- git runs in the C locale for `git worktree add`, so the messages it matches are English.

## What ahpd has today

- `commit` runs `git add -A` and `git commit --quiet -m`, with the person's signing and identity config ([`code://packages/sdk/src/repo/worktrees.ts#L316-L324`](../../packages/sdk/src/repo/worktrees.ts#L316-L324)).
- An archived session's dirty tree is committed when `archiveDirtyWorktree` is `commit`, and a failed commit keeps the tree ([`code://packages/sdk/src/host/lifecycle.ts#L1917-L1923`](../../packages/sdk/src/host/lifecycle.ts#L1917-L1923)).
- A managed tree and the worktree cleanup method commit the same way ([`code://packages/sdk/src/host/lifecycle.ts#L1957-L1965`](../../packages/sdk/src/host/lifecycle.ts#L1957-L1965), [`code://packages/sdk/src/host/vscodemethods.ts#L622-L633`](../../packages/sdk/src/host/vscodemethods.ts#L622-L633)).
- A forced removal removes the tree whatever it holds, with no commit before it.
- `create` runs `git worktree add` once ([`code://packages/sdk/src/repo/worktrees.ts#L205-L224`](../../packages/sdk/src/repo/worktrees.ts#L205-L224)).
- A failure's message is git's whole stderr, trimmed ([`code://packages/sdk/src/repo/worktrees.ts#L47-L57`](../../packages/sdk/src/repo/worktrees.ts#L47-L57)).
- `cutTree` does not catch a failed `create`, so the session does not start ([`code://packages/sdk/src/host/lifecycle.ts#L1700-L1708`](../../packages/sdk/src/host/lifecycle.ts#L1700-L1708)).
- A search for `lfs` in `packages/sdk/src` and for `worktreeGitLfsUnavailable` in `packages` finds nothing.
- ahpd sends no system notification with VS Code's `kind` in its `_meta`.

## Who writes

- `packages/sdk/src/repo/worktrees.ts` and `packages/sdk/src/host/lifecycle.ts`: [host/20261129-1021-a-remote-base-is-fetched-before-the-cut](../plans/host/20261129-1021-a-remote-base-is-fetched-before-the-cut/plan.md) is planned.
  It adds `fetchBranch` to the `Worktrees` port and calls it in `cutTree` before `create`.
  The LFS retry goes inside `create`, after that fetch.
- `packages/sdk/src/host/lifecycle.ts`: `beorn/main` changes 340 lines, and other `beorn` branches change it too.
  None of them changes `cutTree`, the archive commit or `removeManagedTree`.
- `packages/sdk/src/repo/worktrees.ts` and `packages/sdk/src/host/vscodemethods.ts`: no branch changes them.

## The change

- The commit that keeps work before a tree is removed runs with `--no-gpg-sign` and `--no-verify`.
- When that commit fails for the person's identity, it runs again with a host identity.
- When `git worktree add` fails because git-lfs cannot run, it runs again with the LFS filter off, and the session starts with pointer files.
- A tree made with pointer files gets VS Code's `worktreeGitLfsUnavailable` notice in the chat, and the agent is told about pointer files.
- A path too long, a missing git-lfs and a lock file left by another git process each get VS Code's plain message.

## Questions for the plan

- The plan must ask Softov whether the fallback to a host identity also applies to the archive commit.
- The plan must ask Softov whether ahpd adds a commit that keeps the work before a forced removal.
- The plan must ask Softov for the name and the email of the host identity.

## Open points

- Not checked: how VS Code's retry resets the branch that the failed `git worktree add` made.
