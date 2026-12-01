---
title: A user state up answers only progress on Windows
status: open
date: 2026-12-01
severity: minor
refs:
  - "[code://packages/computer/test/userstate.test.ts#L211-L222](../../packages/computer/test/userstate.test.ts#L211-L222) - \"links a container that already has a state volume with the setting off\""
  - "[code://packages/computer/test/fixtures/devcontainer.mjs#L137-L160](../../packages/computer/test/fixtures/devcontainer.mjs#L137-L160) - the fake CLI writes the progress line when `up` starts"
  - "[code://packages/computer/test/fixtures/devcontainer.mjs#L296-L429](../../packages/computer/test/fixtures/devcontainer.mjs#L296-L429) - the locked docker record write, then the result and the exit"
  - "[code://packages/computer/src/devcontainer.ts#L1513-L1529](../../packages/computer/src/devcontainer.ts#L1513-L1529) - the error, which shows stdout but not the exit code"
---

## Symptom

| Case | Run | What it said |
| --- | --- | --- |
| links a container that already has a state volume with the setting off | 46685467879, `windows (4/4)`, #563 at `e52ddb49b` | `Dev Container CLI returned an invalid result: {"type":"progress","step":"building"}` at line 218, after 2314 ms |

The second `connect` of the case failed. #563 changes only `packages/agent-acp` and `packages/sdk/src/resources/attachments.ts`. The other 106 cases of the shard passed.

## Cause

Unknown.
The fake CLI's stdout held the progress line and no result.
Either the fake exited before it wrote the result, or the result line was lost at `process.exit`.
The error message does not say the exit code, so the log cannot tell the two apart.
Between the two writes, the fake reads and replaces the shared docker record under a lock.

## Impact

A Windows CI job fails at random, and the PR or merge that waits on `check-windows` waits.

## Workaround

None. Running the job again is not a fix.

## Fix

None chosen. The error could also name the CLI's exit code and stderr, which would tell the two causes apart at the next sighting.
