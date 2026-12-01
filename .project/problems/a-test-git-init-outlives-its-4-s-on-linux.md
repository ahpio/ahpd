---
title: A test's git init outlives its 4 s on Linux
status: open
date: 2026-12-01
severity: minor
refs:
  - "[code://tools/wait.ts#L10](../../tools/wait.ts#L10) - `WAIT_MS`, 4000 ms on Linux and 15000 ms on Windows"
  - "[code://tools/git.ts#L23-L37](../../tools/git.ts#L23-L37) - `gitSync` fails a call that outlives `WAIT_MS`"
  - "[code://packages/sdk/test/host-tools.test.ts#L763-L764](../../packages/sdk/test/host-tools.test.ts#L763-L764) - the call that failed"
---

## Symptom

| Case | Run | What it said |
| --- | --- | --- |
| tools the host contributes > the session tools > moves only the chat that asked into a new worktree, with the session's include-files | 46541731154, `linux (1/2)`, PR #551 | `git -C <run>/ahpd-isolate-<x>/project init -q -b main did not finish in 4000 ms`, `spawnSync git ETIMEDOUT` |

The case took 7083 ms. The other 5617 cases of the job passed. #551 changes only `packages/sdk/src/host/handshake.ts`, which the case does not reach.

## Cause

Unknown.
A `git init` in an empty folder takes milliseconds. A runner that stalls for over 4 s, on I/O or CPU, fails the first `gitSync` call of a case. 148 test calls use `gitSync` with the same bound.

## Impact

A CI job fails at random, and a PR waits for a run that passes.

## Workaround

None. Running the job again is not a fix.

## Fix

- Raise `WAIT_MS` on Linux, as Windows has 15000 ms.
- Give `gitSync` a longer bound than `WAIT_MS`, since a test's own git call is setup, not the behaviour under test.
- Record the next sighting first, to see whether it is always `git init` or any call.
