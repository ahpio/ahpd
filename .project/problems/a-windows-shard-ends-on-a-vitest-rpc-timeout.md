---
title: A Windows shard ends on a vitest RPC timeout
status: open
date: 2026-11-30
severity: minor
blocks: []
refs:
  - git://ec8d1b2b0 - main at the sighting
  - "[code://.project/plans/container/20261113-0408-a-part-is-pulled-by-its-digest/implemented.md#L39](../plans/container/20261113-0408-a-part-is-pulled-by-its-digest/implemented.md#L39) - the same error on 2026-11-13, from synchronous runs that held the worker"
---

## Symptom

On 2026-11-30, `check-windows` on main failed in job `windows (4/4)` at `ec8d1b2b0`.
All 151 test files passed, and vitest reported one unhandled error, `[vitest-worker]: Timeout calling "onTaskUpdate"`.
The run exited 1 for that error.

## Cause

Unknown.
The error means a worker did not answer vitest's main process in time, which a worker does when a case holds its event loop.
On 2026-11-13 the cause was eleven synchronous script runs in one file.
The log does not name the file or the worker.

## Impact

`check-windows` fails at random on main and on any PR, with every case passing.

## Workaround

None.

## Next

- List the synchronous child process calls in the files of shard 4/4: `spawnSync`, `execSync` and `execFileSync`.
- Record each new sighting here with its run and job.
