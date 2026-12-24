---
title: A runtime kind outlives the host
domain: plugin
status: built
priority: high
created: 2026-12-24
revalidated: 2026-12-24
decisions:
  - decisions/a-runtime-kind-starts-only-when-asked.md
refs:
  - git://9f353c957 - last commit holding briefs/a-supervised-kind-outlives-the-host.md, which this plan covers
  - "[code://packages/sdk/src/types/lists.ts#L196-L246](../../../../packages/sdk/src/types/lists.ts#L196-L246) - `ListKind` classes and runtime hooks"
  - "[code://packages/sdk/src/types/events.ts#L33-L56](../../../../packages/sdk/src/types/events.ts#L33-L56) - `EventName` and `HostEvent` union"
  - "[code://packages/sdk/src/plugins/validate.ts#L1316-L1371](../../../../packages/sdk/src/plugins/validate.ts#L1316-L1371) - `checkListKind` validation"
  - "[code://packages/sdk/src/lists/channel.ts#L200-L275](../../../../packages/sdk/src/lists/channel.ts#L200-L275) - runtime operations, offers and `ServedRow`"
  - "[code://packages/sdk/src/lists/channel.ts#L557-L660](../../../../packages/sdk/src/lists/channel.ts#L557-L660) - runtime operation execution and host `close`"
  - "[code://packages/sdk/src/lists/processes.ts#L56-L65](../../../../packages/sdk/src/lists/processes.ts#L56-L65) - `processUri` and `x-ahpd-processes://` channel"
  - "[code://packages/sdk/src/plugins/plugins.ts#L890-L895](../../../../packages/sdk/src/plugins/plugins.ts#L890-L895) - registering list closers and raising host events"
  - "[code://packages/sdk/test/list-runtime.test.ts](../../../../packages/sdk/test/list-runtime.test.ts) - existing runtime kind tests"
---

## Goal

Unify host-managed and externally supervised services under the single `class: 'runtime'` kind rather than adding a third class.
The host reads live state via `state` and `states`, and routes `start` and `stop` through `invoke`.
It emits `runtime_state_changed` on transitions and leaves running rows alone on close unless `stopOnClose` is true.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `grep -rn "class.*runtime" packages/` - confirmed zero plugins in `ahpd` register `class: 'runtime'` yet; only SDK tests use it.
- `grep -rn "registerClose" packages/sdk/src/` - confirmed `PluginHost.registerClose` already handles plugin watch and socket cleanup on shutdown.
- `grep -rn "a-supervised-kind-outlives-the-host" .project/` - found cross-links in `the-host-keeps-a-machines-services.md` and `a-runtime-kind-starts-only-when-asked.md`.

### Runtime path

```
registerKind(class: 'runtime') -> checkListKind -> foldHostOptions -> listChannel -> snapshot / read / changed / invokeOperation -> runtime_state_changed / close
```

### Gaps

- `class: 'runtime'` tracks running rows only via an in-memory host process map and stops every row on close.
- `ListKind.start` stays pending for the lifetime of the service instead of routing through `invoke` and returning once started.
- `listChannel` does not read live state, merge `x-ahpd-live` fields, support `controlGrant`, degrade read errors to `unreachable`, or emit `runtime_state_changed`.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Unify into two classes (`data` and `runtime`) instead of adding a third `supervised` class | Softov, 2026-12-24 | 01 |
| Route `start` and `stop` through `invoke('start' \| 'stop', row, undefined, undefined, caller)` returning once issued; reuse `host.registerClose()` for watch cleanup | Softov, 2026-12-24 | 01, 02 |
| Read live state via required `state(row)` and optional batch `states(rows, instance)` on `ListKind`; catch read errors as `unreachable` | Softov, 2026-12-24 | 01, 02 |
| `stopOnClose?: boolean` defaults to `false`; when `true`, shutdown reads active rows via `rows.list` plus `states`/`state` and calls `invoke('stop', row)` | Softov, 2026-12-24 | 01, 02 |
| `RuntimeState` carries optional `processId` linking `ServedRow.process` to `x-ahpd-processes://` when `processes` exists; `processes` stays optional | Softov, 2026-12-24 | 01, 02 |
| Optional `controlGrant` overrides the grant on `<kind>/start` and `<kind>/stop` (default `<list>:put`) | Softov, 2026-12-24 | 01, 02 |
| Add `runtime_state_changed` host event firing when a runtime row transitions or finishes | Softov, 2026-12-24 | 01, 02 |

## Proposed architecture

- **Data flow** - `listChannel` reads live state via `states` (batch) or `state` (single row) on snapshot, read, `changed` and `offers`.
  It merges `x-ahpd-live: true` fields onto a fresh copy of `row.record`, attaches `live: { status }` and optional `process`, and computes offers on the enriched record.
- **Event flow** - When live state changes, the kind calls `handle.changed(instance, id)`.
  The channel re-reads row and live state, publishes `added`, `changed` or `removed` to watched queries, and raises `runtime_state_changed` when the observed status transitions.
- **State flow** - `stopped`, `failed` and `completed` offer `start`; `running`, `starting` and `backoff` offer `stop`; `unreachable` hides both.
- **Layer responsibilities** - `@ahpd/sdk`: `ListKind` and `HostEvent` types, validation, `listChannel` lifecycle and `foldHostOptions` wiring · `docs`: plugin documentation.
- **Source-of-truth files** - [`code://packages/sdk/src/types/lists.ts`](../../../../packages/sdk/src/types/lists.ts), [`code://packages/sdk/src/types/events.ts`](../../../../packages/sdk/src/types/events.ts), [`code://packages/sdk/src/plugins/validate.ts`](../../../../packages/sdk/src/plugins/validate.ts), [`code://packages/sdk/src/lists/channel.ts`](../../../../packages/sdk/src/lists/channel.ts), [`code://packages/sdk/src/plugins/plugins.ts`](../../../../packages/sdk/src/plugins/plugins.ts).

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - Unified runtime types and validation](task-01-unified-runtime-types-and-validation.md) | done | - |
| [02 - Unified runtime channel, tests and docs](task-02-unified-runtime-channel-tests-docs.md) | done | 01 |

## Risks and tradeoffs

- Routing `start` and `stop` through `invoke` matches every other kind operation; `checkListKind` checks `invoke` while plugin tests verify each branch.
- Replacing the unused `v0.16.0` `ListKind.start`/`stop` hooks is a breaking change to SDK tests only; zero plugins in `ahpd` register a runtime kind yet.

## Resume state

- **Done so far:** Tasks 01 and 02 completed on 2026-12-24; see [implemented.md](implemented.md).
- **Next action:** none.
- **Open questions:** none.
- **Watch out for:** Never mutate a kind's own `row.record` when merging live fields, and use `clearFolder` in test teardowns.

## Final verification checklist

- [ ] `node scripts/boundary.mjs` passes
- [ ] `node .agents/skills/do-spec/scripts/lint-prose.mjs .project/plans/plugin/20261224-0808-a-runtime-kind-outlives-the-host/` passes
- [ ] `./node_modules/.bin/tsc -p packages/sdk` and `./node_modules/.bin/tsc -p tsconfig.json --noEmit` pass
- [ ] All SDK list tests, `teardown-check.test.ts`, `strippable.test.ts` and `users-read-census.test.ts` pass
- [ ] `./node_modules/.bin/vitepress build docs` passes
