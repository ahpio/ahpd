---
title: A launcher runs vitest and reaps after it
status: todo
depends: []
layer: "tools"
refs:
  - git://5325323da - beorn's fork: `tools/test-run.mjs` and `tools/test-run.test.ts`
  - "[code://tools/test-tmpdir.ts](../../../../tools/test-tmpdir.ts) - the run folder, the run id and `armReap`"
  - "[code://tools/test-reap.ts#L314-L345](../../../../tools/test-reap.ts#L314-L345) - `reap` and `armReap`"
---

## Objective

`node tools/test-run.mjs <vitest args>` runs vitest as its child in a run folder of its own, and reaps the run after vitest exits, however it exits.

## Files

- `CREATE: tools/test-run.mjs` - the launcher.
- `CREATE: tools/test-run.test.ts` - the launcher's cases.
- `UPDATE: tools/test-tmpdir.ts` - takes `AHPD_TEST_RUN` and the run folder from the launcher when they are set, and makes its own when not.
- `UPDATE: tools/test-reap.ts` - `reap` callable from a plain Node script, if it is not.

## Steps

1. Read `git show 5325323da:tools/test-run.mjs` and its test in `/github/ahpd`.
2. Make the run folder, and set `TMPDIR`, `TEMP`, `TMP`, `HOME`, `XDG_CONFIG_HOME`, `XDG_CACHE_HOME` and `XDG_STATE_HOME` under it.
3. Set `AHPD_TEST_RUN` to a new UUID.
4. Start vitest as a child in its own process group, with those variables.
5. Pass SIGINT and SIGTERM on to vitest, and wait for it to exit.
6. Call `reap` with the run id after vitest exits, on success, failure, a signal or SIGKILL.
7. Remove the run folder, and say a folder Windows holds, as `test-tmpdir.ts` does.
8. Exit with vitest's code, or 128 plus its signal.
9. Reuse the run id and folder in `test-tmpdir.ts` when the launcher sets them.
10. Write `test-run.test.ts` with beorn's cases on ahpd's reaper.

## Validation

- `test-run.test.ts`: a run leaves no detached grandchild, on success, on failure, on SIGINT and on SIGTERM.
- `test-run.test.ts`: after a SIGKILL to vitest, the launcher stops its processes and removes its labelled container.
- `test-run.test.ts`: the run's `HOME` is the run folder.
- The launcher's exit code is vitest's.

## Resume
