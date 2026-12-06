---
title: A changed file on Uncommitted offers Discard Changes twice
status: open
date: 2026-12-06
severity: minor
refs:
  - "[code://packages/sdk/src/sessions/changes.ts#L649-L663](../../packages/sdk/src/sessions/changes.ts#L649-L663) - `discard`, kept for ahpapp, on a file and on the changeset"
  - "[code://packages/sdk/src/sessions/changes.ts#L665-L683](../../packages/sdk/src/sessions/changes.ts#L665-L683) - `discard-changes` on Uncommitted, the same act on a file, under the same label"
  - "[code://packages/sdk/src/sessions/changes.ts#L2936-L2943](../../packages/sdk/src/sessions/changes.ts#L2936-L2943) - the Uncommitted list, which offers both"
  - git://6fc27966a - "host: the working set keeps and undoes edits", which added `discard-changes` on Uncommitted beside `discard`
---

## Symptom

A file on a session's Uncommitted changeset shows two buttons named "Discard Changes" in ahpw.
Softov saw it on 2026-12-06 on `task-07-a-bots-group-settings.md` of the group chat builder's worktree.
The file view showed Commit, Discard Changes, Discard Changes, Stage Changes, Unstage Changes and Open file.

## Cause

The Uncommitted list offers two operations for one act:

| Id | Label | Scopes | Act |
| --- | --- | --- | --- |
| `discard` | Discard Changes | `resource`, `changeset` | The file, or every change, back to HEAD |
| `discard-changes` | Discard Changes | `resource` | The file back to HEAD |

`discard` stays because ahpapp asks for the old ids, as its comment says.
`discard-changes` is the id VS Code uses on Uncommitted.
ahpw draws each operation the host lists, so a file gets both.

## Impact

A person sees two buttons with one name and cannot tell them apart.
Both do the same thing, so nothing is lost by a wrong pick.

## Workaround

None needed: either button discards the file.

## Fix

- **A.** On Uncommitted, the host offers `discard` on the whole changeset only, not on a file. Then ahpapp loses its file button if it asks for `discard` on a file.
- **B.** ahpw draws one button per label and act, and prefers `discard-changes`. Other clients still see two.
- **C.** The host drops `discard` once ahpapp asks for `discard-changes`. This needs a change in ahpapp first.
