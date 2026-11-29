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
One rerun of the job, check run 141340375436, failed the same way: process 7408, and the case took 16188 ms.

| Run | Shard | Case time | Result |
| --- | --- | --- | --- |
| main, run 46256845042 | 4/4 | 5205 ms | pass |
| #527, run 46258902646 | 4/4 | 5198 ms | pass |
| #526, run 46258899608 | 3/4 | 14391 ms | fail |
| #526, rerun | 3/4 | 16188 ms | fail |

#526 adds a test file, and the sequencer then puts `tools/test-reap.test.ts` in shard 3/4.

## Cause

Not known.
The line says `taskkill /T /F` did not refuse the root, and the root was still in the process list when `GONE_MS`, 5 s, had passed.
A passing run takes about 5.2 s, close to `GONE_MS`, so the case has little margin on a Windows runner.

## Impact

`check-windows` fails at random on a PR that does not touch the cleanup, and the PR cannot merge until it is green.

## Next

- Record each new sighting here with its run, its job and the pid's line.
- Have the line name the listed process's command line and start time, so a sighting shows what the root was.
