---
title: Every test run goes through one launcher - implemented
date: 2026-11-29
refs:
  - git://6f981cb1b - the launcher and its cases
  - "[code://tools/test-run.mjs](../../../../tools/test-run.mjs)"
  - "[code://tools/test-run.test.ts](../../../../tools/test-run.test.ts)"
  - "[code://tools/test-tmpdir.ts](../../../../tools/test-tmpdir.ts)"
---

Every test run now starts from `tools/test-run.mjs`: the root scripts, each package's `pnpm test` and the CI computer shards.
The launcher runs vitest as its child, with a run folder, a run id and a private home.
After vitest exits, it stops the run's processes, removes the run's labelled containers and volumes, and removes the folder.
That holds also when vitest is killed with `SIGKILL`, which runs no teardown.

## What was built

- [`code://tools/test-run.mjs`](../../../../tools/test-run.mjs) - the launcher.
  It makes the run folder and sets `TMPDIR`, `TEMP`, `TMP`, `HOME` and the three XDG folders under it.
  It sets `AHPD_TEST_RUN` to a new UUID and `AHPD_TEST_RUN_DIR` to the folder.
  It starts vitest in a process group of its own on Linux and macOS, and passes the first `SIGINT` or `SIGTERM` to the group.
  A second signal sends `SIGKILL` to the group, or on Windows stops the vitest tree with `taskkill /T /F`.
  It then calls `reap` with the run id and `removeRun` on the folder, and exits with vitest's code or 128 plus its signal.
- [`code://tools/test-tmpdir.ts`](../../../../tools/test-tmpdir.ts) - takes the launcher's folder and id when both are set, and leaves the folder to the launcher.
  It deletes `AHPD_TEST_RUN_DIR` before any worker starts, so a vitest that a test starts makes a run of its own.
  `removeRun` is its old folder removal, exported for the launcher.
- [`code://tools/test-run.test.ts`](../../../../tools/test-run.test.ts) - the launcher's cases.
- `package.json`, the 13 package manifests and `.github/workflows/ci.yml` call the launcher in place of `vitest run`.
- DEVELOPER.md says what the launcher gives a run.

## Verified

- `tools/test-run.test.ts`, 7 cases.
  Five cases on Linux and macOS stop a detached grandchild after success, failure, `SIGINT`, `SIGTERM` and a `SIGKILL` to vitest.
  Their exit codes are 0, 1, 130, 143 and 137, the run folder is gone, and a process of the outer run is still there.
  The `SIGKILL` case also removes a labelled container and volume where Docker answers.
  Two cases on every platform check the exit code, and that `HOME` is the run's `home` folder.
  They also check that the XDG folders are in the run folder.
- With the launcher's `reap` taken out, the `SIGINT`, `SIGTERM` and `SIGKILL` cases fail.
- Through the test queue, these suites passed: activepieces 177, agent-acp 412, agent-claude 755, agent-cofold 335 and agent-pi 283 tests.
  bot 288, push 79, tasks 70, tunnel-devtunnel 101 and webhook 124 tests also passed.
  sdk passed 5464 tests with 6 skipped, server passed 2011 with 2 skipped, and computer passed 701 with 4 skipped.
  `tools/` passed 11 tests.
- Through the launcher: `pnpm test` in `packages/agent-claude` passed 755 tests, and in `packages/agent-pi` it passed 283.
- Through the launcher: the 33 other test files that read `HOME`, `homedir()` or an XDG folder passed 893 tests with 4 skipped.
  No labelled container or volume was left after the runs.
- `pnpm typecheck` passes.
  `tools/` is not in `tsconfig.json`, and `tools/test-run.test.ts` and `tools/test-tmpdir.ts` also pass `tsc` with a config that includes them.

## Departures from the plan

- `tools/test-reap.ts` is unchanged, because a plain Node 22.18 script imports it already: Node strips the types.
- The launcher names the folder for the setup in a new variable, `AHPD_TEST_RUN_DIR`.
  The setup deletes it before the workers start, so a nested vitest does not reap the outer run by its id.
- `XDG_CONFIG_HOME` is the run's `config` folder, the one that `test-tmpdir.ts` already set, and not `home/.config` as in 5325323da.
  `XDG_CACHE_HOME` and `XDG_STATE_HOME` are its `cache` and `state` folders.
- A second `SIGINT` or `SIGTERM` stops vitest at once, as the plan's risks say.
  In 5325323da a second signal does nothing.
- On Windows the launcher does not pass the first signal on, because vitest shares the console and gets the Ctrl-C itself.
- No test failed on the private `HOME`, so step 4 of task 02 changed no test.

## Left for later

- On Windows, `os.homedir()` reads `USERPROFILE`, which the launcher does not set, so a test there still sees the person's home folder through it.
- On Windows the private `HOME` hides the runner's global git config, where CI sets `core.longpaths true`.
  `check-windows` is the first run of the launcher there.
- On Node 22, importing `test-reap.ts` from the launcher can write a type stripping warning to stderr.
  Node 24 writes none.
