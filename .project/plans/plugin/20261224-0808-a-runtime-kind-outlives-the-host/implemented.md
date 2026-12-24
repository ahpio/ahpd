---
title: A runtime kind outlives the host - implemented
date: 2026-12-24
refs:
  - "[code://packages/sdk/src/types/lists.ts](../../../../packages/sdk/src/types/lists.ts) - `RuntimeStatus`, `RuntimeState` and unified `class: 'runtime'` fields"
  - "[code://packages/sdk/src/types/events.ts](../../../../packages/sdk/src/types/events.ts) - `runtime_state_changed` host event"
  - "[code://packages/sdk/src/plugins/validate.ts](../../../../packages/sdk/src/plugins/validate.ts) - `checkListKind` validation for unified `runtime` kinds"
  - "[code://packages/sdk/src/lists/channel.ts](../../../../packages/sdk/src/lists/channel.ts) - live state reads, `x-ahpd-live` merging, `processId` linking, `controlGrant`, `stopOnClose` and `runtime_state_changed`"
  - "[code://packages/sdk/src/plugins/plugins.ts](../../../../packages/sdk/src/plugins/plugins.ts) - event emitter and `stopOnClose` closer wiring"
  - "[code://packages/sdk/test/list-runtime.test.ts](../../../../packages/sdk/test/list-runtime.test.ts) - unified runtime test suite"
  - "[code://docs/plugins/PLUGINS.md](../../../../docs/plugins/PLUGINS.md) - unified `class: 'runtime'` and `runtime_state_changed` docs"
---

Host-managed and externally supervised services now share one unified `class: 'runtime'` list kind.
The host reads live state via `state` and optional batch `states`, and routes `start` and `stop` through `invoke` under `controlGrant`.
It emits `runtime_state_changed` on transitions and leaves running rows alone at close unless `stopOnClose` is true.

## What was built

- [`code://packages/sdk/src/types/lists.ts`](../../../../packages/sdk/src/types/lists.ts) and [`code://packages/sdk/src/types/index.ts`](../../../../packages/sdk/src/types/index.ts) - added `RuntimeStatus` and `RuntimeState`, replaced separate `start`/`stop` with `state`, `states`, `controlGrant` and `stopOnClose`.
- [`code://packages/sdk/src/types/events.ts`](../../../../packages/sdk/src/types/events.ts) - added `RuntimeStateChangedEvent` and `'runtime_state_changed'` to `EventName` and `HostEvent`.
- [`code://packages/sdk/src/plugins/validate.ts`](../../../../packages/sdk/src/plugins/validate.ts) - validated `state`, optional `states`, `controlGrant` and `stopOnClose` on `runtime` kinds and rejected them on non-runtime kinds.
- [`code://packages/sdk/src/lists/channel.ts`](../../../../packages/sdk/src/lists/channel.ts) and [`code://packages/sdk/src/plugins/plugins.ts`](../../../../packages/sdk/src/plugins/plugins.ts) - replaced `runs` with live state reads, `x-ahpd-live` merging, `processId` links, `controlGrant`, `runtime_state_changed` and `stopOnClose`.
- [`code://packages/sdk/test/list-runtime.test.ts`](../../../../packages/sdk/test/list-runtime.test.ts), [`code://packages/sdk/test/list-caller.test.ts`](../../../../packages/sdk/test/list-caller.test.ts) and [`code://packages/sdk/test/plugin-lists.test.ts`](../../../../packages/sdk/test/plugin-lists.test.ts) - covered every runtime status, batch/fallback reads, `processId`, `controlGrant`, `runtime_state_changed`, `unreachable`, `stopOnClose` (`false` and `true`) and validation.
- [`code://docs/plugins/PLUGINS.md`](../../../../docs/plugins/PLUGINS.md) - documented unified `class: 'runtime'` and `runtime_state_changed`.

## Verified

- All SDK list tests (`list-runtime`, `list-caller`, `plugin-lists`, `list-channel`, `list-processes`, `list-instances`, `list-added-operations`, `lists`), `teardown-check.test.ts`, `strippable.test.ts` and `users-read-census.test.ts` passed.
- `scripts/boundary.mjs`, `lint-prose.mjs`, `plans.mjs`, `tsc -p packages/sdk`, `tsc -p tsconfig.json --noEmit` and `vitepress build docs` passed.

## Departures from the plan

- none.

## Left for later

- Concrete runtime kinds (`systemd`, `launchd`, `process-compose`) belong to the `@ahpd/services` and `@ahpd/services-process-compose` plugins.
