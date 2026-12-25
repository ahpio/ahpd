---
title: Root-only plugin options marker
domain: plugin
status: built
priority: high
created: 2026-12-25
revalidated: 2026-12-25
refs:
  - git://3d0def204 - ahpd main after PR #810 merged
  - "[code://packages/server/src/readonly.ts#L1-L294](../../../../packages/server/src/readonly.ts#L1-L294) - generic JSON Schema walker for readOnly options"
  - "[code://packages/server/src/pluginschannel.ts#L755-L830](../../../../packages/server/src/pluginschannel.ts#L755-L830) - x-ahpd/plugins/options write path"
  - "[code://packages/server/src/commands/plugin.ts#L540-L625](../../../../packages/server/src/commands/plugin.ts#L540-L625) - CLI and HTTP plugin config set and unset"
  - "[code://packages/server/src/rootconfig.ts#L420-L500](../../../../packages/server/src/rootconfig.ts#L420-L500) - root/configChanged plugin options write path"
  - "[code://packages/sdk/src/host/actions.ts#L620-L650](../../../../packages/sdk/src/host/actions.ts#L620-L650) - RootConfigPort.write call site"
  - "[code://packages/sdk/src/types/host.ts#L1498-L1515](../../../../packages/sdk/src/types/host.ts#L1498-L1515) - RootConfigPort interface"
  - "[code://packages/server/src/commands/update.ts#L315-L345](../../../../packages/server/src/commands/update.ts#L315-L345) - existing deployment-token-only AHP check"
  - "[code://packages/server/src/commands/scopes.ts#L1-L67](../../../../packages/server/src/commands/scopes.ts#L1-L67) - deploymentOnly error helper and HTTP root check"
  - "[code://docs/plugins/PLUGINS.md#L140-L175](../../../../docs/plugins/PLUGINS.md#L140-L175) - plugin optionsSchema readOnly documentation"
---

## Goal

Add a generic host-enforced schema marker so plugins can declare options that only root may change over AHP, HTTP, or the terminal.
Holders of `plugin:options` or `config:write` cannot modify marked options, closing privilege-escalation paths such as adding `NODE_OPTIONS` to `plainEnv` or clearing `systemd.prefix`.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- Read `packages/server/src/readonly.ts` - confirmed the walker already resolves `properties`, `patternProperties`, `additionalProperties`, `items`, `allOf`, `anyOf`, `oneOf`, and local `$ref` with fail-closed `UNRESOLVABLE_REF`.
- Read `packages/server/src/pluginschannel.ts`, `commands/plugin.ts`, `rootconfig.ts`, and `packages/sdk/src/host/actions.ts` - verified all four plugin-option write surfaces and found `RootConfigPort.write` does not yet receive the caller.
- Read `packages/server/src/commands/update.ts`, `restart.ts`, `authorize.ts`, and `scopes.ts` - verified existing root checks (`isRoot(actor)` on HTTP, `reader !== undefined || (owner !== undefined && !owner.startsWith('root:'))` on AHP, and `deploymentOnly(...)`).

### Runtime path

```
AHP x-ahpd/plugins/options | HTTP /api/plugin/config/{set,unset} | AHP root/configChanged | CLI plugin config -> schema marker walker (readonly.ts) -> root check -> refuse non-root or persist config.json
```

### Gaps

- No schema marker exists between freely writable options (`plugin:options`) and file-only options (`readOnly: true`).
- `RootConfigPort.write(values)` in `@ahpd/sdk` does not pass caller identity (`principal`, `root`) into `rootconfig.ts`.
- `@ahpd/services` options `plainEnv`, `systemd.prefix`, `systemd.unitDir`, and `changeLog` are currently writable by any holder of `plugin:options`.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Build the root-only option marker as a generic host PR before services PR 2, reusing the `readOnly` schema walker (`allOf`, `anyOf`, `oneOf`, `$ref`, fail-closed) | Softov, 2026-12-25, chose "root-only marker in its own PR" over making paths file-only, keeping writable, or building inside PR 2 | 01, 02 |
| Name the schema marker `rootOnly: true` and document in `PLUGINS.md` that it is an ahpd keyword read the same way as `readOnly` | Softov, 2026-12-25, chose "`rootOnly: true`" over `x-ahpd-rootOnly` and `x-ahpd-deploymentOnly` | 01, 03 |
| Enforce `rootOnly: true` on all three remote write paths (`x-ahpd/plugins/options`, HTTP `plugin config set`/`unset`, and `root/configChanged` via optional `caller` on `RootConfigPort.write`), allow the local CLI, let non-root callers save sibling options, carry forward omitted root-only options under `rootConfigWrite: "replaced"`, and fail closed on unreadable manifests | Softov, 2026-12-25, chose "all three remote write paths + allow local CLI" over skipping `root/configChanged` | 01, 02 |
| Allow `rootOnly: true` writes on a host with no users directory, matching `x-ahpd/update` and `x-ahpd/restart` | Softov, 2026-12-25, chose "allow on a no-users host" over making them file-only there | 02 |
| Count only the deployment connection token (and local CLI) as root; refuse any signed-in person (even holding `*:*`) and any plugin connection with the existing `deploymentOnly` message | Softov, 2026-12-25, chose "only the deployment token counts as root" over also allowing `*:*` holders | 02 |
| Mark `@ahpd/services` options `plainEnv`, `systemd.prefix`, `systemd.unitDir`, and `changeLog` as `rootOnly: true` in PR A (PR 2 will add `launchd.labelPrefix`, `launchd.agentDir`, and `launchd.logDir`) | Softov, 2026-12-25, chose "mark services options in PR A" over waiting for PR 2 | 02 |

## Proposed architecture

- **Schema walker reuse** - Generalize `packages/server/src/readonly.ts` to walk any boolean marker with the same fail-closed `$ref` and combinator rules.
  Reuse its preservation helper for omitted fields under `rootConfigWrite: "replaced"`.
- **SDK caller plumb** - Extend `RootConfigPort.write` in `packages/sdk/src/types/host.ts` with an optional second parameter `caller?: ToolCaller` and pass connection caller info from `packages/sdk/src/host/actions.ts`.
- **Write-surface enforcement** - Check the root-only marker on `x-ahpd/plugins/options`, HTTP `plugin config set`/`unset`, and `root/configChanged`, allowing root and local CLI while refusing non-root callers with `deploymentOnly`.
- **Services manifest** - Mark `plainEnv`, `systemd.prefix`, `systemd.unitDir`, and `changeLog` in `packages/services/package.json` if Softov chooses Option 5A.
- **Layer responsibilities** - `packages/sdk`: optional `caller` on `RootConfigPort.write` · `packages/server`: generalized marker walker and write-surface checks · `docs/plugins/PLUGINS.md`: documentation · `packages/services`: manifest markers (if Option 5A).
- **Source-of-truth files** - [`code://packages/server/src/readonly.ts`](../../../../packages/server/src/readonly.ts), [`code://packages/server/src/pluginschannel.ts`](../../../../packages/server/src/pluginschannel.ts), [`code://packages/server/src/commands/plugin.ts`](../../../../packages/server/src/commands/plugin.ts), [`code://packages/server/src/rootconfig.ts`](../../../../packages/server/src/rootconfig.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - Generalize schema walker and RootConfigPort caller](task-01-schema-walker-and-sdk-caller.md) | done | - |
| [02 - Enforce root-only marker on every write surface](task-02-enforce-write-surfaces.md) | done | 01 |
| [03 - Tests, docs, and verification](task-03-tests-and-docs.md) | done | 02 |

## Risks and tradeoffs

- Passing optional `caller` to `RootConfigPort.write` changes an SDK interface.
  Making `caller` optional keeps full backward compatibility for existing hosts and tests.
- Under `rootConfigWrite: "replaced"`, a non-root caller saving a sibling option on a plugin would appear to delete omitted root-only options.
  Preserve omitted root-only options for non-root callers the same way `preserveReadOnly` preserves omitted `readOnly` options.
- A broken or unreadable manifest could hide root-only markers on a disabled plugin.
  Keep the existing fail-closed schema read on every remote write surface.

## Resume state

- **Done so far:** All three tasks built and verified; see [implemented.md](implemented.md).
- **Next action:** Wait for Softov's PR A review and merge before starting services PR 2 (`launchd` kind).
- **Watch out for:** Reuse the existing `readonly.ts` walker rather than duplicating `$ref`/combinator traversal, and test `allOf`, `anyOf`, `oneOf`, `$ref`, unresolvable `$ref`, disabled plugins, and `rootConfigWrite: "replaced"`.

## Final verification checklist

- [x] Schema walker handles top-level, nested, `allOf`, `anyOf`, `oneOf`, local `$ref`, and unresolvable `$ref` fail-closed for both `readOnly` and the root-only marker.
- [x] All remote write surfaces (`x-ahpd/plugins/options`, HTTP `plugin config set`/`unset`, and `root/configChanged`) enforce the marker and allow root and local CLI.
- [x] Non-root callers can still edit sibling non-root-only options on the same plugin, including under `rootConfigWrite: "replaced"`.
- [x] Docs in `docs/plugins/PLUGINS.md` explain the marker, its difference from `readOnly: true`, and `plugin:install` scope.
- [x] All tests, `pnpm typecheck`, `pnpm boundary`, `pnpm sdk-range`, `lint-prose.mjs`, `plans.mjs`, and `vitepress build docs` pass.
