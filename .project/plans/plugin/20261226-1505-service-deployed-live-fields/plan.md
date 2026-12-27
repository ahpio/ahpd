---
title: Live deployed and deploying fields on service rows
domain: plugin
status: built
priority: medium
created: 2026-12-26
revalidated: 2026-12-26
requires:
  - plans/plugin/20261225-2347-deploy-plugin/plan.md
refs:
  - "[code://packages/sdk/src/types/lists.ts#L105-L165](../../../../packages/sdk/src/types/lists.ts#L105-L165) - ListDeclaration and ListRow shapes"
  - "[code://packages/sdk/src/types/lists.ts#L445-L522](../../../../packages/sdk/src/types/lists.ts#L445-L522) - ListOperation and ServedList shapes mirrored by registerListFields"
  - "[code://packages/sdk/src/types/plugin.ts#L1985-L2025](../../../../packages/sdk/src/types/plugin.ts#L1985-L2025) - PluginHost registration methods and contracts documentation"
  - "[code://packages/sdk/src/plugins/validate.ts#L1215-L1320](../../../../packages/sdk/src/plugins/validate.ts#L1215-L1320) - checkList and checkListOperation validation helpers"
  - "[code://packages/sdk/src/plugins/plugins.ts#L780-L905](../../../../packages/sdk/src/plugins/plugins.ts#L780-L905) - fold logic for lists, kinds, and list operations"
  - "[code://packages/sdk/src/plugins/plugins.ts#L2705-L2750](../../../../packages/sdk/src/plugins/plugins.ts#L2705-L2750) - registerList and registerOperation host methods"
  - "[code://packages/sdk/src/lists/channel.ts#L435-L470](../../../../packages/sdk/src/lists/channel.ts#L435-L470) - withLiveFields and liveFields enforcement"
  - "[code://packages/sdk/src/lists/channel.ts#L620-L725](../../../../packages/sdk/src/lists/channel.ts#L620-L725) - served, rowsOf, and find row materialization"
  - "[code://packages/sdk/src/lists/channel.ts#L755-L895](../../../../packages/sdk/src/lists/channel.ts#L755-L895) - changed and instanceMoved subscriber updates"
  - "[code://packages/sdk/src/lists/channel.ts#L945-L1150](../../../../packages/sdk/src/lists/channel.ts#L945-L1150) - wire(), kinds() schema projection, and write live-field guards"
  - "[code://packages/services/src/plugin.ts#L140-L170](../../../../packages/services/src/plugin.ts#L140-L170) - service list registration opting in with acceptsFields: true"
  - "[code://packages/deploy/src/plugin.ts#L455-L555](../../../../packages/deploy/src/plugin.ts#L455-L555) - deploy plugin registration and pipeline change callbacks"
  - "[code://packages/deploy/src/store.ts#L45-L80](../../../../packages/deploy/src/store.ts#L45-L80) - DeployStore currentRelease and deployment records"
---

## Goal

Surface live `deployed` and `deploying` fields directly on `service://` rows so clients see the active release and any in-progress deploy at a glance.
Keep `@ahpd/services` and `@ahpd/deploy` strictly decoupled through a generic opt-in SDK registration (`host.registerListFields`) so `@ahpd/services` never imports or names `@ahpd/deploy`.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `grep -rn "registerOperation" packages/sdk/src/` - confirmed how cross-plugin list extensions validate at `apply()`, resolve load-order-independently in `fold()`, and wire handles in `listChannel`.
- `grep -n "x-ahpd-live\|withLiveFields\|liveFields" packages/sdk/src/lists/channel.ts` - confirmed `withLiveFields` merges live properties onto a fresh copy of `record` and `create`/`update` refuse any write naming a live field.
- `grep -n "onDeploymentChanged\|onReleaseChanged" packages/deploy/src/pipeline.ts` - confirmed `pipeline.ts` notifies on deploy start, every step transition, switch, finish, failure, and rollback.

### Runtime path

```
@ahpd/services registers x-ahpd-services with acceptsFields: true
  -> @ahpd/deploy calls host.registerListFields({ channel: 'x-ahpd-services', kinds, schema, read })
  -> fold() verifies acceptsFields === true (else warns and drops) and drops colliding field names with a warning
  -> listChannel merges readOnly + x-ahpd-live schemas into kinds(), refuses writes to added fields
  -> rowsOf/find/instanceMoved call batch read(rows: readonly { id, instance?, kind }[], instance)
  -> @ahpd/deploy calls fieldsHandle.changed(undefined, service) on deploy/release changes -> live row update
```

### Gaps

- `ListDeclaration` has no `acceptsFields` opt-in flag.
- `PluginHost` has no `registerListFields` method, validation helper, contract check (`contracts.listFields`), or `fold()` handling.
- `listChannel` does not merge external read-only live field schemas, batch-read external fields, or wire external `changed(instance, id)` handles.
- `@ahpd/services` does not opt into external fields, and `@ahpd/deploy` does not attach `deployed`/`deploying` or trigger `service://` refreshes on deploy/release transitions.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Build all four deferred items as separate PRs in order 1 -> 2 -> 3 -> 4, planning and reviewing each before coding | Softov, 2026-12-26, chose "separate PRs 1 -> 2 -> 3 -> 4" over skipping or reordering | 01, 02 |
| New `host.registerListFields` API gated by list owner opt-in (`acceptsFields: true`); refused with plugin warning when not opted in; read-only live fields, colliding names dropped with warning, batch `read` gets only `{ id, instance?, kind }`, `changed(instance, id)` handle, errors drop fields safely | Softov, 2026-12-26, chose "new registerListFields with list opt-in acceptsFields: true" over any list (2A) and over registerOperation (2B) | 01 |
| Visibility matches `service:get` on the row with `whoAsked` omitted from both `deployed` and `deploying` | Softov, 2026-12-26, chose "3A without whoAsked" over 3A with whoAsked and over 3B | 02 |
| Structured objects omitted when absent: `deployed: { releaseId, version, sha, strategy, deployedAt, deploymentId }` and `deploying: { deploymentId, versionAsked, step, startedAt, rollbackOf? }` | Softov, 2026-12-26, chose "4A structured objects omitted when absent" over 4B flat strings | 02 |
| After a rollback, `deployed.deployedAt` and `deployed.deploymentId` show the most recent finished deployment that switched that release to current, falling back to `release.createdAt` and `release.deploymentId` | Softov, 2026-12-26, chose "A: most recent finished deployment that switched release to current" over B (release original creation time and deployment ID) | 02 |

## Proposed architecture

- **Data flow** - `ListDeclaration` gains `acceptsFields?: boolean` (default `false`; only the first/owning declaration decides it).
  `host.registerListFields(fields)` validates shape at `apply()`, checks `contracts.listFields` for each field name when a manifest declares contracts, and resolves in `fold()`.
  In `fold()`, if the target list is missing or `list.acceptsFields !== true`, the host emits a plugin warning and drops the registration.
  For each target kind, any field name colliding with the kind's own `schema.properties` or an earlier plugin's accepted field is dropped with a warning.
  Each accepted property schema is copied with `readOnly: true` and `'x-ahpd-live': true`.
- **Event flow** - `registerListFields` returns `{ changed(instance, id) }` wired by `listChannel` to trigger `changed(key)` and push `x-ahpd-services/changed` to subscribers.
  Calling `changed` on an unwired handle (e.g., when `@ahpd/services` is absent or did not opt in) validates `id` and is a safe no-op.
  In `@ahpd/deploy`, `onDeploymentChanged` and `onReleaseChanged` invoke `fieldsHandle.changed(undefined, service)` so deploy start, step transitions, switch, finish, fail, and rollback stream live onto `service://` rows.
- **State flow** - `listChannel` runs one batch `read(frozenRows, instance)` per `(provider, kind, instance)` in `rowsOf`, `find`, and `instanceMoved`.
  `frozenRows` holds only frozen `{ id, instance?, kind }` objects; stored records, `env`, secrets, and `reader` are never passed.
  Only declared accepted field names with non-`undefined` values are merged onto a fresh copy of `record`.
  If `read` throws, a plugin warning is recorded and those fields are omitted without breaking the list.
  `liveFields(kind)` includes added field names so `create` and `update` refuse writes naming them.
- **Layer responsibilities** - `packages/sdk`: types, validation, `contracts.listFields`, `fold()`, and `listChannel` schema/read/write/refresh wiring.
  `packages/services`: add `acceptsFields: true` on `registerList` (zero references to deploy).
  `packages/deploy`: declare `contracts.listFields: ["deployed", "deploying"]`, register `deployed` and `deploying` via `host.registerListFields`, and trigger `changed(undefined, service)` on deploy/release updates.
- **Source-of-truth files** - [`code://packages/sdk/src/types/lists.ts`](../../../../packages/sdk/src/types/lists.ts), [`code://packages/sdk/src/plugins/plugins.ts`](../../../../packages/sdk/src/plugins/plugins.ts), [`code://packages/sdk/src/lists/channel.ts`](../../../../packages/sdk/src/lists/channel.ts), [`code://packages/services/src/plugin.ts`](../../../../packages/services/src/plugin.ts), and [`code://packages/deploy/src/plugin.ts`](../../../../packages/deploy/src/plugin.ts).

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - SDK opt-in registerListFields API and list channel wiring](task-01-sdk-register-list-fields.md) | done | - |
| [02 - Wire acceptsFields in services and deployed/deploying in deploy](task-02-services-deploy-wiring-and-tests.md) | done | 01 |

## Risks and tradeoffs

- **Load order between plugins** - `@ahpd/deploy` may load before `@ahpd/services`.
  Resolving `registerListFields` in `fold()` (matching `registerOperation`) keeps load order independent while refusing lists without `acceptsFields: true` via plugin warnings.
- **Malicious or buggy field provider** - An enricher could return undeclared keys or throw.
  The channel drops undeclared keys, ignores collisions, freezes input rows without stored records, and catches thrown errors into plugin warnings.
- **Second declaration spoofing `acceptsFields`** - Another plugin re-declaring the same list must not flip `acceptsFields` from `false` to `true`.
  Only the owning (first) declaration's `acceptsFields` flag is kept in `fold()`.

## Resume state

- **Done so far:** Tasks 01 and 02 implemented and verified; see [implemented.md](implemented.md).
- **Next action:** Review and merge PR 1, then plan PR 2 (`image` deploy strategy).
- **Watch out for:** Keep `@ahpd/services` free of any import or mention of `@ahpd/deploy`.

## Final verification checklist

- [x] `ListDeclaration.acceptsFields` defaults to `false`; only the owning declaration controls it.
- [x] `host.registerListFields` refuses lists without `acceptsFields: true` with a plugin warning and drops the registration.
- [x] Colliding field names (with the kind's own schema or an earlier plugin) are dropped with a warning; undeclared keys returned by `read` are ignored.
- [x] Batch `read` receives only frozen `{ id, instance?, kind }` (never `record`, `env`, or secrets); thrown errors warn and omit fields without breaking the list.
- [x] Added fields appear in kind schema with `readOnly: true` and `x-ahpd-live: true`, and `create`/`update` refuse inputs naming them.
- [x] `@ahpd/services` sets `acceptsFields: true` and still never imports `@ahpd/deploy`.
- [x] `@ahpd/deploy` surfaces `deployed` and `deploying` (without `whoAsked`, omitted when absent) on `service://` rows and pushes live updates through `changed(undefined, service)`.
- [x] Docs, build, typecheck, boundary/sdk-range/i18n checks, and unit/integration tests pass.
