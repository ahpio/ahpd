---
title: The host says whether folder keys ignore case
created: 2026-12-01
refs:
  - git://da2af9b01 - the commit of ahpd the facts were checked at, origin/main after 0.16.0
  - git://9f04a0193e28 - the commit of VS Code main the reference facts were checked at
  - git://f27b55386167 - VS Code's commit that publishes the policy and makes the client read it
  - git://661626d0e72f - VS Code's 1.148.0 tag, which does not have the key
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentWorkingDirectoryKeyPolicyMeta.ts#L6-L28 - the key `vscode.workingDirectoryKeyPolicy`, its two values, and a missing value that keeps the client's own guess
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L214 - the host's value, from its own OS
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L822-L838 - `withPublishedWorkingDirectoryIdentities`, which writes the policy beside the scope ids and the folder keys
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/state/sessionState.ts#L1131-L1141 - the client's comparer for each policy
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/state/sessionState.ts#L1671-L1672 - a scope id the host did not record, derived with the host's policy
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/state/sessionState.ts#L1801-L1802 - a folder key the host did not record, derived with the host's policy
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/agentHostWorkingDirectories.ts#L24-L35 - a folder key is the URI's comparison key, and a scope id is the SHA-1 of the sorted keys
  - "[code://packages/sdk/src/host/facts.ts#L159-L199](../../packages/sdk/src/host/facts.ts#L159-L199) - the folder keys and scope ids ahpd publishes today"
  - "[code://packages/sdk/src/sessions/changes.ts#L263](../../packages/sdk/src/sessions/changes.ts#L263) - `folded`, the one place ahpd folds path case, on Windows only"
---

# The host says whether folder keys ignore case

A VS Code window finds a folder's Git state and GitHub facts in session `_meta` under a key for the folder.
When the host did not record that key, the window derives it, and it folds path case by the window's own OS.
A Windows or macOS window that talks to an ahpd host on Linux can then derive a key that does not match.
VS Code's host now says its own rule in `vscode.workingDirectoryKeyPolicy`, and the window derives keys with it.
ahpd publishes the same key, so a window on any OS derives the keys an ahpd host writes.

## What others do

VS Code's host at `9f04a0193e28`:

- The key is `vscode.workingDirectoryKeyPolicy` in session `_meta`. Its value is `ignoreCase` or `matchCase`, for `file:` folders. Other schemes always fold.
- The host takes the value from its own OS: `matchCase` on Linux, `ignoreCase` on macOS and Windows.
- The host writes the policy each time it publishes the scope ids and the folder keys of the session's folders and of each chat's folders.
- A window reads the recorded keys and scope ids first. For a folder the host did not record, it derives the key with the host's policy.
- A missing or unknown value keeps the window's old guess from its own OS, so other hosts are not changed.
- A folder key is the folder URI's comparison key. A scope id is the SHA-1 of the sorted, distinct keys of a folder list.

Which windows read it:

- The 1.148.0 tag does not have `agentWorkingDirectoryKeyPolicyMeta.ts`. A 1.148 window derives keys with its own OS and ignores the key.
- A window built from main after `f27b55386167` reads it. That commit changed the remote host provider's tests, so the window reads it from a remote host too.

## What ahpd has today

- No file in `packages/` names `workingDirectoryKeyPolicy`.
- [`code://packages/sdk/src/host/facts.ts#L159-L199`](../../packages/sdk/src/host/facts.ts#L159-L199) publishes `workingDirectoryKeys` as `{ [folder]: folder }`, the folder URI as ahpd writes it, and only when the folder has GitHub facts.
- The same lines publish `workingDirectoryScopeIds` for each chat that is not the default chat. The id is the SHA-1 of the sorted folder strings, not of comparison keys.
- [`code://packages/sdk/src/sessions/changes.ts#L263`](../../packages/sdk/src/sessions/changes.ts#L263) folds path case for change rows on Windows only. No other code folds the case of a folder key.

## Who writes

- `packages/sdk/src/host/facts.ts`: no open branch, worktree or fork branch changes it at `da2af9b01`. The fork's `beorn/main` does not change it.
- The brief *A chat's folders change, and each folder has its own Git* adds keys beside these. This change is small and goes first.

## The change

- Every session with a folder carries `vscode.workingDirectoryKeyPolicy` in its `_meta`.
- ahpd publishes the policy that matches its own keys: `matchCase` on every OS, since ahpd's keys are exact (defaulted, 2026-12-01).
  So a window derives the keys that ahpd uses, also from a macOS or Windows host.
- The value is published with the folder keys and scope ids in [`code://packages/sdk/src/host/facts.ts`](../../packages/sdk/src/host/facts.ts), so it reaches the session's state and its summary.
- A 1.148 window ignores the key. A window from VS Code main uses it against ahpd, and so can ahpw.

## Open points

- Not checked: whether ahpd's `uriOf` spells a folder URI as VS Code's `URI.toString()` does, for example a space, a `#` or a Windows drive letter. A difference makes a derived key miss a recorded one.
- Not checked: whether ahpw derives folder keys, or reads only the keys the host records.
