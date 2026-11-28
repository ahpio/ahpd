---
title: A test run cleans up - implemented
date: 2026-11-28
refs:
  - "[code://tools/test-reap.ts](../../../../tools/test-reap.ts)"
  - "[code://tools/test-tmpdir.ts](../../../../tools/test-tmpdir.ts)"
  - "[code://packages/computer/src/testrun.ts](../../../../packages/computer/src/testrun.ts)"
---

Each test run now has an id in `AHPD_TEST_RUN`, and every container and volume the computer provider makes under it carries the label `ahpd.test-run=<id>`.
When the run ends, it stops the processes that carry its id and removes its labelled containers and volumes.
That holds when the run passed, failed, or was stopped by `SIGINT` or `SIGTERM`.
It touches nothing that another run or a person made.

## What was built

- [`code://packages/computer/src/testrun.ts`](../../../../packages/computer/src/testrun.ts) - the label `ahpd.test-run` and the flags and labels of the current run, empty outside a run.
- [`code://packages/computer/src/runtime.ts`](../../../../packages/computer/src/runtime.ts) - the label on machines, part volumes and their helpers, state seed helpers and the user id probe.
  It is also in dev container `runArgs` and Compose labels.
- [`code://packages/computer/src/environments.ts`](../../../../packages/computer/src/environments.ts), [`code://packages/computer/src/userstate.ts`](../../../../packages/computer/src/userstate.ts) and [`code://packages/computer/src/template.ts`](../../../../packages/computer/src/template.ts) - the label on environment volumes and containers, state volumes, and the template helper.
- [`code://tools/test-reap.ts`](../../../../tools/test-reap.ts) - `reap` and `armReap`.
- [`code://tools/test-tmpdir.ts`](../../../../tools/test-tmpdir.ts) - sets the id, arms the cleanup, and runs it before the run's folder is removed.

## How it finds and stops things

- Linux reads `/proc/<pid>/environ` and `/proc/<pid>/stat`.
- macOS reads `ps -A -E -ww -o pid=,ppid=,pgid=,command=`.
- Windows reads each process's environment block from its PEB with a small C# type that PowerShell compiles, and stops each process with `taskkill /T /F`.
- On Linux and macOS, a process group is stopped whole only when its leader carries the id.
  The runner's own group is never stopped whole, and any other process is stopped alone.
- The runner itself is never stopped; the teardown also leaves the runner's direct children, which are vitest's workers and close after it.
- Docker objects go after the processes: the labelled containers, then the labelled volumes and each container's own `ahpd-git-<name>` volume.
- Each thing that cannot be stopped or removed is one `test-reap:` line, and nothing throws.

## Verified

- `tools/test-reap.test.ts`, 3 cases.
  One case checks that the git volume prefix matches the computer's.
  One case stops a detached process whose parent exited.
  It removes a labelled container, a labelled volume and the container's unlabelled git volume.
  It leaves the same set made under another id.
  One case stops a run by `SIGINT` and checks that the `exit` handler did the same.
- `packages/computer/test/computer-git-fetch.test.ts` reads the label on a real machine.
- `tools/test-reap.test.ts` with `packages/computer/`: 45 files, 704 passed, 4 skipped.
  No `ahpd-gitfetch-*`, `ahpd-fargit-*` or labelled container or volume was left after it.
- The whole suite: 641 files passed and 1 skipped, 10788 tests passed and 36 skipped, with nothing of the run left in Docker afterwards.
- `pnpm typecheck` passes.

## Departures from the plan

- Task 01's Files name only `environments.ts` for the label.
  The label is also added in `runtime.ts`, `userstate.ts` and `template.ts`, because those make the machines and most volumes.
- A machine's git volume is made by Docker from the machine's `-v`, which cannot carry a label.
  Making it first in a test run changed the calls that two cases check, and they failed.
  So the teardown removes the volume named for each labelled container instead.
- Six scripted-Docker tests check exact labels, `runArgs` or calls, and now expect the run's label beside them.
- The `SIGINT` case is skipped on Windows, because one process there cannot send another a `SIGINT`.
- The plan's ref to the deleted problem file is now a `git://` ref, and the link to it in `.project/working/HANDOFF.md` now names this plan.

## Left for later

- The Windows and macOS paths ran on no machine here; `check-windows` is their first run.
- A part volume is a cache that several runs share by name.
  A run that made one removes it at its end, and Docker refuses the removal while another run's machine mounts it.
