---
title: A test run cleans up what it starts
created: 2026-11-28
refs:
  - git://6e9bf9a94 - main when the facts were checked
  - "[code://tools/test-tmpdir.ts](../../tools/test-tmpdir.ts) - the run's own folder: `TMPDIR`, `TEMP`, `TMP`, `XDG_CONFIG_HOME` and `CLAUDE_CONFIG_DIR`, removed when the run ends"
  - "[code://vitest.config.ts#L25](../../vitest.config.ts#L25) - `globalSetup`, which runs that file once per run"
  - "[code://.project/problems/a-git-fetch-case-leaves-its-machine-in-docker.md](../problems/a-git-fetch-case-leaves-its-machine-in-docker.md) - 17 containers and 51 volumes that failed and killed runs left behind"
  - "[code://packages/computer/src/environments.ts#L255-L260](../../packages/computer/src/environments.ts#L255-L260) - the labels ahpd puts on what it makes in Docker"
---

# A test run cleans up what it starts

A test run leaves nothing behind when it ends: no process, no Docker container, no volume.
Today a run removes its own folder, but a process a test started and lost, or a machine a failed case made, outlives the run.
The goal: every run stops the processes and removes the Docker containers and volumes it started.
That holds for a run that passed, failed or was stopped with Ctrl-C, on Linux, macOS and Windows. (Softov, 2026-11-28, chose all three)

## What ahpd has today

- `tools/test-tmpdir.ts` runs once per run, by `globalSetup`.
  It points `TMPDIR`, `TEMP`, `TMP`, `XDG_CONFIG_HOME` and `CLAUDE_CONFIG_DIR` at a folder of the run's own, and removes it at the end.
- Nothing stops a process a test started and did not stop. A detached grandchild keeps running after vitest exits.
- A failed or killed computer case leaves its container and its git volume in Docker. On 2026-11-27 there were 17 containers and 51 volumes, as the problem file says.
- ahpd already labels what it makes in Docker (`environments.ts:255-260`), so a run can find its own by a label.

## Who writes

No open PR on ahpio/ahpd and no other session's worktree changes `tools/` or `vitest.config.ts` at 6e9bf9a94.
Each session that runs tests on this machine runs them through vitest, so every one of them gets the change.

## The change

- Each run has an id, which every process it starts carries in its environment.
- Every container and volume a test makes carries a label with the run's id.
- When the run ends, the processes that carry the id are stopped.
  The containers and volumes with its label are removed, whether the run passed, failed or was stopped by a signal.
- On Linux and macOS the run's processes are stopped by their process group.
  A process that left the group is found by the id in its environment.
- On Windows the run's processes are stopped as a tree with `taskkill /T`.
  A process whose parent is gone is found by the id in its environment.
- A run that cannot stop or remove something says so in one line with its name, and does not fail because of it.
- The problem file is deleted once a plan covers it.
