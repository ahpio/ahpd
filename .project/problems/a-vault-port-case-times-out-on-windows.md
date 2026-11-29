---
title: A vault port case times out on Windows
status: open
date: 2026-11-29
severity: minor
blocks: []
refs:
  - "[code://packages/server/test/vault-port.test.ts#L83-L85](../../packages/server/test/vault-port.test.ts#L83-L85) - the case, which runs the server's command line"
  - git://8286450dc - main at the sighting
---

## Symptom

On 2026-11-29, `check-windows` on main failed in job `windows (2/4)`: run 46226948316 at `8286450dc`.
The case `says a plugin took the vault over, and hands its secret to the plugins after it` in `packages/server/test/vault-port.test.ts` timed out at its 20000 ms limit.
The case before it in the file has the same limit.
The next run on main passed.

## Cause

Not known.
The case starts the server's command line more than once, and the job's tests took 497 s in all.

## Impact

`check-windows` fails at random on main and on any PR.

## Next

- Read how long each command line takes on the Windows runner, from a passing run's log.
- Record each new sighting here with its run and job.
