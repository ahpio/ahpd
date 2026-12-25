---
title: Create @ahpd/services package scaffold and kind-agnostic core
status: done
depends:
  - task-01-sdk-rowkey-followups.md
layer: "services core"
refs:
  - "[briefs/the-host-keeps-a-machines-services.md](../../../briefs/the-host-keeps-a-machines-services.md) - services core design"
  - "[code://packages/messaging/package.json](../../../../packages/messaging/package.json) - first-party plugin manifest pattern"
  - "[code://packages/messaging/src/plugin.ts](../../../../packages/messaging/src/plugin.ts) - plugin registration pattern"
---

## Objective

Create `packages/services/` with its plugin manifest and a kind-agnostic core covering types, schemas, policy/grants, JSONL change log, monitor, kind registration, and host tools.

## Files

- `CREATE: packages/services/package.json` - package metadata, peer `@ahpd/sdk` range, `ahpd` manifest with `readOnly: true` options, grants, and contracts.
- `CREATE: packages/services/tsconfig.json` - TypeScript build config extending `tsconfig.base.json`.
- `CREATE: packages/services/README.md` - package overview and configuration reference.
- `CREATE: packages/services/icon.svg` - light theme plugin icon.
- `CREATE: packages/services/icon-dark.svg` - dark theme plugin icon.
- `CREATE: packages/services/src/index.ts` - package entry exporting `name`, `title`, `defaults`, `apply`, and core types.
- `CREATE: packages/services/src/core/types.ts` - neutral `ServiceRecord`, live state, capabilities, options, drift, and `ServiceKindAdapter` interfaces.
- `CREATE: packages/services/src/core/schema.ts` - JSON Schemas for full record, `configure`, `setCommand`, `logs`, `accept`, and `serviceSecretPaths`.
- `CREATE: packages/services/src/core/policy.ts` - row-aware grant checks, field classification, `remoteCommands`, `env`/`plainEnv`, `fromEnv`/instance-owner refusals, capabilities, `ifVersion`, and action validation.
- `CREATE: packages/services/src/core/changelog.ts` - mode `0600` JSONL change log and audit writer.
- `CREATE: packages/services/src/core/monitor.ts` - periodic drift, gave-up, memory, and health check runner with per-row drift cache, host alerts, and trigger events.
- `CREATE: packages/services/src/core/actions.ts` - safe `exec: { argv }` and localhost `http` row-action runner with `ListProcesses` support.
- `CREATE: packages/services/src/core/register.ts` - generic `registerServiceKind` wiring any `ServiceKindAdapter` to `host.registerKind`.
- `CREATE: packages/services/src/core/tools.ts` - agent host tools relaying the session owner's grants.
- `CREATE: packages/services/src/plugin.ts` - plugin `apply` registering the `service` list, grants, trigger type, tools, and configured kinds.

## Steps

1. Create `packages/services/package.json`, `tsconfig.json`, `README.md`, and icons matching sibling first-party plugins.
2. Implement `src/core/types.ts` and `src/core/schema.ts` with neutral schemas, `env` plus `plainEnv`, and `serviceSecretPaths`.
3. Implement `src/core/policy.ts` with row-aware grant checks, `remoteCommands`, capability checks, `ifVersion`, and services' unit limits.
4. Implement `src/core/changelog.ts`, `src/core/actions.ts`, and `src/core/monitor.ts`.
5. Implement `src/core/register.ts`, `src/core/tools.ts`, and `src/plugin.ts`, keeping `src/core/` free of any kind name.

## Validation

- Run `npx tsc -p packages/services` and verify zero type errors.
- Confirm `src/core/` contains no references to `systemd`, `launchd`, `process-compose`, or `@ahpd/deploy`.

## Resume

Done.
Created `packages/services/` with manifest, kind-agnostic core, policy enforcement, mode `0600` JSONL change log, monitor, action runner, registration bridge, and 10 grouped agent tools.
