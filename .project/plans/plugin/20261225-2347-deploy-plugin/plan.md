---
title: Deploy plugin and service prefix validation
domain: plugin
status: built
priority: medium
created: 2026-12-25
revalidated: 2026-12-25
requires:
  - plans/plugin/20261225-1404-services-launchd-kind/plan.md
refs:
  - "[code://.project/briefs/the-host-keeps-a-machines-services.md#L276-L315](../../../../.project/briefs/the-host-keeps-a-machines-services.md#L276-L315) - deploy strategies, folder layout, lists, rollback, and options"
  - "[code://packages/services/src/plugin.ts#L160-L200](../../../../packages/services/src/plugin.ts#L160-L200) - systemd prefix and launchd labelPrefix reading at plugin load"
  - "[code://packages/services/package.json#L130-L176](../../../../packages/services/package.json#L130-L176) - rootOnly optionsSchema for systemd and launchd prefixes"
  - "[code://packages/services/src/core/tools.ts](../../../../packages/services/src/core/tools.ts) - grouped agent tools in services"
  - "[code://packages/sdk/src/types/lists.ts#L440-L470](../../../../packages/sdk/src/types/lists.ts#L440-L470) - ListOperation and ListOperationHandle contracts for registerOperation"
  - "[code://packages/sdk/src/lists/channel.ts#L750-L860](../../../../packages/sdk/src/lists/channel.ts#L750-L860) - live changed and instanceMoved push visibility and instance list mechanics"
  - "[code://packages/sdk/src/plugins/plugins.ts#L2777-L2791](../../../../packages/sdk/src/plugins/plugins.ts#L2777-L2791) - dynamic addInstance and removeInstance on ListKindHandle"
  - "[code://packages/sdk/src/access/relay.ts#L23](../../../../packages/sdk/src/access/relay.ts#L23) - RELAY_PROOF_TTL_MS is 60 seconds and standing delegations mint no proof"
  - "[code://packages/sdk/src/kinds/operations.ts#L339-L345](../../../../packages/sdk/src/kinds/operations.ts#L339-L345) - scopedGrantOf appends the target row key to any row-pattern grant"
  - "[code://packages/server/src/commands/vaultexec.ts#L1-L120](../../../../packages/server/src/commands/vaultexec.ts#L1-L120) - ahpd vault exec CLI contract for step secret delivery"
---

## Goal

Validate `systemd.prefix` and `launchd.labelPrefix` at plugin load in `@ahpd/services`, add configurable `rootOnly` `tools` options to both plugins, and ship `@ahpd/deploy` as an independent workspace package.
`@ahpd/deploy` runs versioned deploys on service rows, keeps persistent `deployments` and `releases` instance lists keyed `<service>/<id>`, and supports rollback to any release on disk.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `grep -rn "deploy" packages/services/src/` - confirmed `@ahpd/services` stores `record.deploy` opaquely under `service:command` plus `remoteCommands` and never imports deploy.
- `grep -rn "addInstance\|removeInstance\|instances" packages/sdk/src/` - verified dynamic host-owned `addInstance` and `removeInstance` work cleanly before and after host start.
- `grep -rn "RELAY_PROOF\|mintProof\|listOperation" packages/sdk/src/` - confirmed `RELAY_PROOF_TTL_MS` is 60 seconds and standing delegations never mint a downstream proof.
- `grep -rn "supportsRowPatterns\|canForRow" packages/sdk/src/access/` - confirmed segment-aware `*` makes `service:rollback:web/*` match `web/<id>` while refusing `webadmin/<id>`.

### Runtime path

```
caller -> x-ahpd/invokeOperation (<kind>/deploy on x-ahpd-services://)
       -> host checks service:deploy:<service> and opens long process on x-ahpd-processes://
       -> @ahpd/deploy checks allowedUsers, acquires deploy.lock, ensures host-owned service instance
       -> resolve -> fetch (git or artifact) -> build -> beforeSwitch -> atomic switch -> restart (plugin:deploy) -> check -> prune
       -> updates persistent deployments.json, releases.json, and emits deploy trigger
```

```
caller -> x-ahpd/invokeOperation (release/rollback on x-ahpd-releases:// target <service>/<release>)
       -> host checks service:rollback:<service>/<release>; @ahpd/deploy checks allowedUsers
       -> acquires deploy.lock, switches current symlink to release folder, restarts service as plugin:deploy, checks health
       -> records a new deployment row with rollbackOf and updates release current/previous flags
```

### Gaps

- `packages/services/src/plugin.ts` accepts any non-empty string for `systemd.prefix` and `launchd.labelPrefix`, allowing `../x`, slashes, whitespace, or control characters.
- `packages/services/src/core/tools.ts` has no `rootOnly` `tools.read` / `tools.write` option.
- `packages/sdk/src/lists/channel.ts` checks per-reader `rows.read`/`rows.list` on snapshot, direct read, and reconcile, but skips it in `changed` and `instanceMoved`, which would leak live updates for cross-subject filtering.
- `packages/deploy` does not exist yet.

## Answers

| What | Source | Task |
| --- | --- | --- |
| PR 3 ships `@ahpd/deploy` as a separate package and `@ahpd/services` never imports it | Softov, 2026-12-25, chose "three PRs: core+systemd, launchd, deploy" over a single PR | 04 |
| Commit 1 rejects `/`, `\`, `..`, whitespace, and control chars in `systemd.prefix` and `launchd.labelPrefix` at load | Softov, 2026-12-25, PR 3 prompt follow-up from #812 review | 01 |
| `@ahpd/deploy` declares `service:get` and `service:control` and restarts only the deployed row as `plugin:deploy` | Softov, 2026-12-25, chose "1A" over relaying the caller's proof | 05, 06 |
| `releases` and `deployments` are instance lists with one host-owned instance per service (`<service>/<id>`) so `service:rollback:web/*` never matches `webadmin/*` | Softov, 2026-12-25, chose "instance list with <service>/<release> keys" over plain-list IDs and the SDK grantTarget hook | 04, 06 |
| `allowedUsers` is `readOnly`; `stateDir`, `strategies`, `passEnv`, `git.allowedRepos`, `artifact.allowedSources`, `kinds`, and `tools` are `rootOnly`; `keep` and `timeouts` stay open | Softov, 2026-12-25, chose "3A" over making repos, sources, passEnv, and strategies file-only | 04 |
| Ship both `git` and `artifact` strategies in PR 3 and refuse `image` as later | Softov, 2026-12-25, chose "4A" over git only | 05 |
| Surface deploy state on `deployments`, `releases`, and `processes` with no inline `deployed`/`deploying` on service rows yet (record in `deferred.md`) | Softov, 2026-12-25, chose "5A" over adding an SDK hook now | 06 |
| Agent tools use a `rootOnly` `tools` option in both `@ahpd/services` and `@ahpd/deploy`: `tools.read` (`on`/`optIn`/`off`, default `on`) and `tools.write` (`optIn`/`off`, default `optIn`, never `on`) | Softov, 2026-12-25, chose "configurable tools option in both plugins" over fixed tools, all opt-in, or none | 02, 06 |
| Seeing a row in `deployments` or `releases` requires both the list grant and `service:get` on that row's service | Softov, 2026-12-25, chose "7A" over the list grant alone | 03, 06 |
| `allowedUsers` guards both `deploy` and `rollback`; steps get `passEnv` only with secrets via `ahpd vault exec service:<name>`; logs are scrubbed and mode 0600 | Softov, 2026-12-25, PR 3 prompt and answers | 04, 05 |

## Proposed architecture

- **Data flow** - `deployments.json` and `releases.json` store persistent history (mode 0600) under `<stateDir>/deploy/`; per-service files live in `<stateDir>/deploy/<name>/` (`objects/`, `releases/<sha>/`, `current`, `deploy.log`, `deploy.lock`).
- **Event flow** - `@ahpd/deploy` subscribes to `x-ahpd-services://` to add and remove host-owned instances as services appear and go.
  Long deploy runs stream redacted progress to `x-ahpd-processes://` and emit `deploy` trigger events (`succeeded`, `failed`, `rolled_back`).
- **State flow** - Startup marks any deployment still `running` in `deployments.json` as `outcome unknown at <step>` without resuming.
  Stale locks from dead processes are cleaned safely.
- **Layer responsibilities** - `@ahpd/services` handles prefix checks and `tools`; `@ahpd/sdk` filters live pushes per reader; `@ahpd/deploy` owns lists, strategies, runner, `untar`, and tools.
- **Source-of-truth files** - [`code://packages/services/src/plugin.ts`](../../../../packages/services/src/plugin.ts), [`code://packages/sdk/src/lists/channel.ts`](../../../../packages/sdk/src/lists/channel.ts), and `packages/deploy/src/`.

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - Services prefix validation](task-01-services-prefix-validation.md) | done | - |
| [02 - Services tools option](task-02-services-tools-option.md) | done | 01 |
| [03 - SDK live-push reader filter](task-03-sdk-live-push-reader-filter.md) | done | 02 |
| [04 - Deploy package and storage](task-04-deploy-package-and-storage.md) | done | 03 |
| [05 - Deploy pipeline and strategies](task-05-deploy-pipeline-and-strategies.md) | done | 04 |
| [06 - Deploy lists, ops, tools, and tests](task-06-deploy-lists-ops-tools-tests.md) | done | 05 |

## Risks and tradeoffs

- **What `@ahpd/deploy` opens** - `service:deploy` runs declared commands as ahpd's OS user under `allowedUsers`.
  `service:rollback` switches `current`, restarts the service, and runs checks.
  Secrets come only through `ahpd vault exec service:<name>`, and writes stay under `<stateDir>/deploy/`.
- **Restart authority** - `plugin:deploy` holds `service:get` and `service:control` and restarts only the target row after caller authorization; the README states this explicitly.
- **Dynamic service instances** - `addInstance` and `removeInstance` mirror `x-ahpd-services://` with `owner: 'host'`.
  `deployments.json` and `releases.json` retain history on disk even after a service goes.
- **Archive extraction safety** - Unpacking remote tarballs risks path traversal and symlink escape.
  A zero-dependency `untar` enforces safe relative paths, rejects links and special files, and checks SHA-256 first.
- **Log secret leakage** - Step stdout and stderr stay in mode-0600 `deploy.log` with env values scrubbed, and never appear in the RPC response.

## Resume state

- **Done so far:** All six tasks completed and verified locally on branch `feat/deploy-plugin`.
- **Next action:** Open PR 3 against `main` and confirm CI is green.
- **Watch out for:** Never import `@ahpd/deploy` from `@ahpd/services`, keep commits separated cleanly, commit as `Softov <lfs@softov.dev>` with no co-author trailers, and test `service:rollback:web/*` refusal on `webadmin/*`.

## Final verification checklist

- [x] Commit 1 validates `systemd.prefix` and `launchd.labelPrefix` with schema, runtime, and `loadPlugins` problem tests.
- [x] Commit 2 adds `rootOnly` `tools` option to `@ahpd/services` with tests.
- [x] Commit 3 fixes SDK live-push reader filtering in `lists/channel.ts` with tests.
- [x] Commit 4 ships `packages/deploy` with instance lists, strategies, `tools` option, `deferred.md`, and zero imports from `@ahpd/services` into `@ahpd/deploy`.
- [x] `service:rollback:web/*` allows `web/<release>` and refuses `webadmin/<release>`.
- [x] `pnpm build`, `node scripts/boundary.mjs`, `node scripts/sdk-range.mjs`, `node tools/i18n-check.mjs`, and full test suite pass.
- [x] `plugin-contracts`, `plugin-icons`, and `plugin-compat` server tests cover `deploy`.
- [x] `node .agents/skills/do-spec/scripts/lint-prose.mjs` passes with zero findings on the plan folder.
- [ ] PR is opened against `main` with CI green before asking to merge.
