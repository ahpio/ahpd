---
title: Build deploy step runner, strategies, and pipeline
status: done
depends:
  - task-04-deploy-package-and-storage.md
layer: "packages/deploy"
refs:
  - "[code://.project/briefs/the-host-keeps-a-machines-services.md#L276-L315](../../../../.project/briefs/the-host-keeps-a-machines-services.md#L276-L315) - deploy pipeline steps, strategies, rollback, and outcomes"
  - "[code://packages/server/src/commands/vaultexec.ts#L1-L120](../../../../packages/server/src/commands/vaultexec.ts#L1-L120) - ahpd vault exec invocation for step secret references"
---

## Objective

Implement the isolated process-group step runner and the `git` and `artifact` fetch strategies.
Add atomic `current` symlink switching, service restart as `plugin:deploy`, conditional switch-back on failed checks, and release pruning.

## Files

- `CREATE: packages/deploy/src/runner.ts` - detached process-group runner with `passEnv`-only env, `ahpd vault exec service:<name>` secret wrapping, timeout killing `-pid`, and mode-0600 redacted `deploy.log`.
- `CREATE: packages/deploy/src/strategies.ts` - `git` bare object-store plus worktree fetch and `artifact` HTTPS download with `{version}` expansion, mandatory SHA-256 check, and safe `untar`.
- `CREATE: packages/deploy/src/pipeline.ts` - full deploy sequence (`resolve`, `fetch`, `build`, `beforeSwitch`, `switch`, `restart`, `check`, `prune`) and `rollback` sequence.

## Steps

1. Build `runner.ts` using `spawn` with `shell: false`, `detached: true`, stripped environment (`passEnv` only), and no control characters.
2. Route any step declaring `$secret` references through `ahpd vault exec service:<name> --env VAR=<ref> ... -- <argv>`.
3. Kill the whole process group (`-pid`, `SIGTERM` then `SIGKILL`) on timeout or abort signal.
4. Write step output only to mode-0600 `deploy.log` with env values scrubbed, never returning raw logs in RPC responses.
5. Implement `git` strategy in `strategies.ts`, enforcing `git.allowedRepos`, bare `objects/` store, commit resolution, and worktree checkout.
6. Implement `artifact` strategy in `strategies.ts`, enforcing `artifact.allowedSources`, HTTPS-only URLs, `{version}` substitution, mandatory SHA-256, and `untar`.
7. Refuse `image` strategy with a clear later error and refuse unknown or disabled strategies by name.
8. Implement `pipeline.ts` enforcing `allowedUsers` for both `deploy` and `rollback`, running all steps and restarting via `plugin:deploy`.
9. Switch `current` back and restart only when the health check fails and the row declares `migrations: "expand-only"` with a check.
10. Keep `keep` latest releases plus `current`, `previous`, and `pinned` during prune, marking pruned release rows `pruned: true`.
11. Implement `rollback` verifying the release folder exists, switching `current`, restarting, checking health, and recording `rollbackOf`.

## Validation

- Run `packages/deploy/test/deploy-core.test.ts` and `packages/deploy/test/deploy-git-artifact.test.ts`.
- Verify process-group timeout cleanup, env isolation, `vault exec` wrapping, `git` worktrees, HTTPS-only `artifact` checksums, switch-back rules, and prune retention.

## Resume
