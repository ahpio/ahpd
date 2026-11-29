---
title: A reaped process is still listed on Windows
status: open
date: 2026-11-29
severity: minor
blocks: []
refs:
  - "[code://tools/test-reap.ts#L149-L165](../../tools/test-reap.ts#L149-L165) - `stopTreeOnWindows`, which says a root still listed after `GONE_MS` was left running"
  - "[code://tools/test-reap.test.ts#L128-L141](../../tools/test-reap.test.ts#L128-L141) - the case that expects the cleanup to say nothing"
  - git://8bf0046a1 - the head of #526 when the case failed
---

## Symptom

On 2026-11-29, `check-windows` of #526 failed in job `windows (3/4)` (check run 141333791246).
The case `stops the run's processes and removes its Docker objects, and nothing of another run` in `tools/test-reap.test.ts` failed at line 139.
The cleanup said one line: `test-reap: process 1192 of run <run> was left running: it did not stop`.
The case took 14391 ms.
#526 changes only the sdk's permission rules, and `check` on Linux passed on the same commit.

## Cause

Not known.
The line says `taskkill /T /F` did not refuse the root, and the root was still in the process list when `GONE_MS`, 5 s, had passed.
No other run of this case has shown the line since #523 merged.

## Impact

`check-windows` fails at random on a PR that does not touch the cleanup, and the PR cannot merge until it is green.

## Next

- Record each new sighting here with its run, its job and the pid's line.
- Have the line name the listed process's command line and start time, so a sighting shows what the root was.
