---
title: Image deploy strategy for @ahpd/deploy
domain: plugin
status: built
priority: medium
created: 2026-12-26
revalidated: 2026-12-26
requires:
  - plans/plugin/20261225-2347-deploy-plugin/plan.md
  - plans/plugin/20261226-1505-service-deployed-live-fields/plan.md
refs:
  - "[code://.project/briefs/the-host-keeps-a-machines-services.md#L275-L315](../../../../.project/briefs/the-host-keeps-a-machines-services.md#L275-L315) - deploy brief section naming image strategy"
  - "[code://.project/plans/plugin/20261225-2347-deploy-plugin/deferred.md](../../../../.project/plans/plugin/20261225-2347-deploy-plugin/deferred.md) - deferred image strategy entry"
  - "[code://packages/deploy/src/types.ts#L1-L185](../../../../packages/deploy/src/types.ts#L1-L185) - DeployStrategy, DeployDeclaration, ReleaseRecord, and DeployOptions"
  - "[code://packages/deploy/src/options.ts#L305-L620](../../../../packages/deploy/src/options.ts#L305-L620) - strategy allowlists, allowedUsers guard, and deploy declaration validation"
  - "[code://packages/deploy/src/strategies.ts#L1-L274](../../../../packages/deploy/src/strategies.ts#L1-L274) - git and artifact resolve/fetch implementations"
  - "[code://packages/deploy/src/pipeline.ts#L300-L704](../../../../packages/deploy/src/pipeline.ts#L300-L704) - executeDeploy and executeRollback pipelines"
  - "[code://packages/deploy/src/runner.ts#L1-L258](../../../../packages/deploy/src/runner.ts#L1-L258) - detached process-group runner, passEnv, vault exec, and log scrubbing"
  - "[code://packages/deploy/src/plugin.ts#L75-L185](../../../../packages/deploy/src/plugin.ts#L75-L185) - deployment, release, and deployed schemas"
  - "[code://packages/deploy/package.json#L95-L165](../../../../packages/deploy/package.json#L95-L165) - rootOnly and readOnly plugin optionsSchema"
  - "[code://packages/services/src/core/policy.ts#L50-L90](../../../../packages/services/src/core/policy.ts#L50-L90) - remoteCommands enforcement and service:command boundary"
---

## Goal

Add the `image` deploy strategy to `@ahpd/deploy` so supervised services can pull OCI images, pin them by content digest, switch releases, and roll back.
Preserve the narrow trust boundaries of `@ahpd/services` and `@ahpd/deploy`, including `remoteCommands: false`, file-only `allowedUsers`, rootless daemon checks, fail-closed allowlists, and per-service secret isolation.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `grep -rni "image" .project/plans/plugin/20261225-2347-deploy-plugin/ .project/briefs/ packages/deploy/src/ packages/services/src/` - confirmed `image` is refused in `options.ts` and `strategies.ts`, and listed in `deferred.md`.
- `grep -rn "docker" packages/computer/src/ packages/deploy/src/ packages/services/src/` - checked existing Docker CLI invocation patterns.
- `grep -rn "rootOnly" packages/server/src/` - confirmed `readOnlyChangeIn` walks nested `readOnly: true` fields inside `rootOnly: true` objects independently.

### Runtime path

```
x-ahpd/invokeOperation (<kind>/deploy { version }) [service:deploy]
  -> executeDeploy checks allowedUsers (file-only) and parses deploy declaration
  -> resolve checks rootless daemon (unless file-only allowRootfulDaemon: true), validates deploy.image against allowedImages, pulls via isolated temp DOCKER_CONFIG/REGISTRY_AUTH_FILE, inspects RepoDigests
  -> fetch tags ahpd-deploy/<service>:<releaseId> and writes releases/<id>/image.json
  -> beforeSwitch (optional) runs with AHPD_IMAGE, AHPD_IMAGE_DIGEST, and exact {image} argv token replacement
  -> switch retags ahpd-deploy/<service>:current to the digest and swaps current symlink
  -> restart invokes <kind>/restart via plugin:deploy (service:control; no unit edits)
  -> check runs health probe with AHPD_IMAGE, AHPD_IMAGE_DIGEST, and {image} replacement (plus switch-back on expand-only)
  -> prune untags stale ahpd-deploy/<service>:<releaseId> tags beyond keep (never current, previous, or pinned)
```

### Gaps

- `DeployStrategy`, `options.ts`, `plugin.ts` schemas (`DEPLOYMENT_SCHEMA`, `RELEASE_SCHEMA`, `DEPLOYED_FIELD_SCHEMA`), and `packages/deploy/package.json` refuse or omit `"image"`.
- No OCI image reference validator, `image.allowedImages` prefix matcher, rootless daemon guard, or isolated per-deploy registry auth helper exists.
- `pipeline.ts` does not dispatch `image` strategy steps (`resolve`, `fetch`, `beforeSwitch` `{image}` replacement, `switch` local tagging, offline `rollback`, and `prune` untagging).

## Answers

| What | Source | Task |
| --- | --- | --- |
| Build PR 2 (`image` deploy strategy) as its own PR after PR 1 | Softov, 2026-12-26, chose "separate PRs 1 -> 2 -> 3 -> 4" over skipping or reordering | 01, 02 |
| Local tags `ahpd-deploy/<service>:<releaseId>` plus `ahpd-deploy/<service>:current`, with zero unit-file edits, keeping `remoteCommands: false` intact and deploy limited to `service:get` and `service:control` | Softov, 2026-12-26, chose "1A: local tags" over 1B (digest rewrite on services) and 1C (file pointer + wrapper) | 01, 02 |
| `image.runtime` enum `"docker" \| "podman"` (`rootOnly: true`, default `"docker"`, on `PATH`) plus optional `image.binary` absolute path (`readOnly: true`, file-only, no control characters) | Softov, 2026-12-26, chose "2C: runtime enum + file-only binary path" over 2A (enum only) and 2B (docker only) | 01 |
| `image.allowedImages` (`rootOnly: true`, default `[]`), requiring fully-qualified `registry/path` prefixes matched by path segment and refusing short names | Softov, 2026-12-26, chose "3A: fully-qualified image.allowedImages" over 3B (registry-host allowlist) and 3C (docker.io normalization) | 01 |
| Fresh temporary `DOCKER_CONFIG` and `REGISTRY_AUTH_FILE` (mode 0700, deleted in `finally`) on every pull, never `~/.docker/config.json`; logins only from `deploy.auth` vault secret via `--password-stdin` to `deploy.image`'s registry | Softov, 2026-12-26, chose "4A: isolated per-deploy vault auth" over 4B (opt-in host auth) and 4C (host auth) | 01 |
| Refuse `deploy.build` on `image`; keep `beforeSwitch` and `check` with `AHPD_IMAGE` and `AHPD_IMAGE_DIGEST` env vars and exact `{image}` argv token replacement | Softov, 2026-12-26, chose "5A: refuse build, keep beforeSwitch/check with env + {image}" over 5B (refuse beforeSwitch) and 5C (env only) | 01, 02 |
| `prune` untags per-release tags beyond `keep` (never `current`, `previous`, or `pinned`); `rollback` verifies the image locally and never contacts a registry | Softov, 2026-12-26, chose "6A: prune untags + offline rollback" over 6B (rollback re-pull) and 6C (no rmi on prune) | 02 |
| Keep default `strategies: ["git", "artifact"]` so root must explicitly opt into `"image"` | Softov, 2026-12-26, chose "7A: keep default git + artifact" over 7B (add image to default) | 01 |
| Refuse rootful Docker or Podman daemons before pulling or rolling back unless file-only `image.allowRootfulDaemon: true` (`readOnly: true`, default `false`) is set; rootless daemons work without opt-in | Softov, 2026-12-26, chose "refuse rootful unless file-only allowRootfulDaemon: true" over warning on every deploy and over documenting only | 01, 02 |
| Include `"image"` in `deployed.strategy` (as well as `deployment` and `release` strategy enums) | Softov, 2026-12-26, explicit requirement in PR 2 approval | 02 |

## Proposed architecture

- **Data flow** - `deploy.image` names a fully-qualified `registry/repository` (under `service:command` and `remoteCommands`).
  `version` names only an OCI tag or `sha256:<64-hex>` digest, never another registry or repository.
  `resolveImageRelease` enforces the rootless guard and validates `deploy.image` against `image.allowedImages`.
  It pulls through an isolated mode-`0700` temp auth directory (using `deploy.auth` via `ahpd vault exec` and `--password-stdin`) and reads the digest from `RepoDigests`.
- **Event flow** - `executeDeploy` and `executeRollback` emit the same `onDeploymentChanged`, `onReleaseChanged`, `service://` live `deployed`/`deploying` updates, and `deploy` trigger events as `git` and `artifact`.
- **State flow** - `fetchImageRelease` tags `ahpd-deploy/<service>:<releaseId>` and writes `releases/<id>/image.json` (`{ image, repository, digest, versionAsked, localTag, currentTag }`).
  `switch` retags `ahpd-deploy/<service>:current` to the pinned digest and swaps `<service>/current -> releases/<id>`.
  `rollback` checks the rootless guard, verifies the digest exists locally (`image inspect`), retags `:current`, swaps `current`, restarts, and checks offline.
  `prune` untags stale `ahpd-deploy/<service>:<releaseId>` tags beyond `keep` and removes their metadata folders while retaining `releases.json` history (`pruned: true`).
- **Layer responsibilities** - `packages/deploy`: options, manifest `optionsSchema`, OCI validation, rootless check, isolated registry auth, image strategy, pipeline switch/rollback/prune, live-field strategy enum, README, and tests.
  `packages/services`: untouched (never imports `@ahpd/deploy`, `remoteCommands: false` stays intact).
- **Source-of-truth files** - [`code://packages/deploy/src/types.ts`](../../../../packages/deploy/src/types.ts), [`code://packages/deploy/src/options.ts`](../../../../packages/deploy/src/options.ts), [`code://packages/deploy/src/strategies.ts`](../../../../packages/deploy/src/strategies.ts), [`code://packages/deploy/src/pipeline.ts`](../../../../packages/deploy/src/pipeline.ts), [`code://packages/deploy/src/plugin.ts`](../../../../packages/deploy/src/plugin.ts), and [`code://packages/deploy/package.json`](../../../../packages/deploy/package.json).

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - Image options, OCI validation, rootless guard, isolated auth, and strategy](task-01-image-options-validation-and-strategy.md) | done | - |
| [02 - Image pipeline switch, offline rollback, prune, schemas, docs, and tests](task-02-pipeline-schemas-docs-and-tests.md) | done | 01 |

## Risks and tradeoffs

- **Rootful daemon privilege escalation** - A rootful `docker` group membership gives `ahpd`'s OS user effective host root access.
  Enforcing a rootless daemon check unless file-only `image.allowRootfulDaemon: true` is set fails closed and documents the trust boundary beside `allowedUsers`.
- **Implicit host Docker config leak** - `passEnv` includes `HOME`, so `docker pull` would silently use `~/.docker/config.json`.
  Overriding `DOCKER_CONFIG` and `REGISTRY_AUTH_FILE` with a fresh mode-`0700` temp directory deleted in `finally` guarantees per-service isolation.
- **Flag injection and unqualified image names** - Short names expand differently across Docker and Podman, and leading `-` injects CLI flags.
  Requiring explicit registry hostnames, validating OCI path/tag/digest syntax, and refusing control characters blocks both.
- **Rollback offline guarantee** - External `docker image prune` can remove untagged digests.
  Tagging each unpruned release `ahpd-deploy/<service>:<releaseId>` protects retained releases until `@ahpd/deploy` prunes them.

## Resume state

- **Done so far:** Tasks 01 and 02 implemented and verified; see [implemented.md](implemented.md).
- **Next action:** Review and merge PR 2, then plan PR 3 (cross-user `systemd` units with `LoadCredential=`).
- **Watch out for:** Keep `@ahpd/services` untouched and free of any import of `@ahpd/deploy`.

## Final verification checklist

- [x] `image.runtime` (`rootOnly`), `image.allowedImages` (`rootOnly`, default `[]`), `image.binary` (`readOnly`), and `image.allowRootfulDaemon` (`readOnly`, default `false`) validated and declared in `packages/deploy/package.json`.
- [x] Unqualified short image names, path traversal, embedded tags/digests, and non-matching prefixes are refused.
- [x] Rootful Docker and Podman daemons are refused on deploy and rollback unless file-only `image.allowRootfulDaemon: true` is set; rootless daemons work without opt-in.
- [x] Every pull uses an isolated mode-`0700` temp auth directory cleaned in `finally`, and `deploy.auth` logs in via `ahpd vault exec` and `--password-stdin`.
- [x] `deploy.build` is refused on `image`; `beforeSwitch` and `check.exec` receive `AHPD_IMAGE`, `AHPD_IMAGE_DIGEST`, and exact `{image}` argv replacement.
- [x] `switch` tags `ahpd-deploy/<service>:<releaseId>` and `ahpd-deploy/<service>:current` with zero unit edits (`remoteCommands: false` intact).
- [x] `prune` untags stale per-release tags beyond `keep` (never `current`, `previous`, or `pinned`); `rollback` verifies the digest locally and never contacts a registry.
- [x] `deployed.strategy`, `deployment.strategy`, and `release.strategy` include `"image"`; `strategies` default remains `["git", "artifact"]`.
- [x] Docs, build, typecheck, boundary/sdk-range/i18n checks, and unit/integration tests pass.
