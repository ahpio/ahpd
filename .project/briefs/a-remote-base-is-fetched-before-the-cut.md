---
title: A remote base is fetched before the cut
created: 2026-11-29
refs:
  - git://07a525a4f - the ahpd main the facts were checked at
  - "[code://packages/sdk/src/host/lifecycle.ts#L1657-L1720](../../packages/sdk/src/host/lifecycle.ts#L1657-L1720) - `cutTree`, which cuts from `config.branch` and fetches nothing"
  - "[code://packages/sdk/src/repo/worktrees.ts#L210-L225](../../packages/sdk/src/repo/worktrees.ts#L210-L225) - the `git worktree add` with the base as its start point"
  - https://github.com/microsoft/vscode/blob/6d819674258f/src/vs/platform/agentHost/node/shared/worktreeIsolation.ts#L1230-L1310 - VS Code fetches a remote branch before it cuts the worktree from it
---

# A remote base is fetched before the cut

A session with worktree isolation and `branch: origin/main` starts from `origin/main` as this host last fetched it, which can be days old.
VS Code's host fetches a remote branch first, so the worktree starts from what the remote holds now.
ahpd fetches the same way, so a session on a remote branch starts current.

## What others do

- VS Code at `6d819674258f`: the start point is the branch the client selected, `config.branch`, as it is. When that branch is a remote head, the host fetches it from its remote first, and a failed fetch is a warning, not a refusal.
- A local branch, such as `main`, is cut as it stands, with no fetch. The default branch that prefers its upstream is only the base the session's changes are compared with.

## What ahpd has today

- `cutTree` passes `config.branch`, or `HEAD`, to `git worktree add` as the start point, as VS Code does.
- Nothing fetches before the cut, so a remote branch is as old as the last `git fetch` in that repository.
- On 2026-11-29 three build sessions with `branch: main` started from a local `main` weeks behind `origin/main`. That case is VS Code's behaviour too: the client named a local branch.

## Who writes

- `packages/sdk/src/host/lifecycle.ts`: no open plan changes `cutTree`.

## The change

- When `config.branch` names a remote branch, the host fetches that branch from its remote before the cut.
- A failed fetch is one warning line, and the cut goes on from the ref as it is.
- A local branch and `HEAD` are cut as they stand.
