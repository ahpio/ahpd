---
title: Root-only plugin options marker - implemented
date: 2026-12-25
refs:
  - "[code://packages/server/src/readonly.ts](../../../../packages/server/src/readonly.ts) - shared readOnly and rootOnly JSON Schema walker"
  - "[code://packages/sdk/src/types/host.ts](../../../../packages/sdk/src/types/host.ts) - optional caller on RootConfigPort.write"
  - "[code://packages/sdk/src/host/actions.ts](../../../../packages/sdk/src/host/actions.ts) - passing connection caller into RootConfigPort.write"
  - "[code://packages/server/src/pluginschannel.ts](../../../../packages/server/src/pluginschannel.ts) - rootOnly check on x-ahpd/plugins/options"
  - "[code://packages/server/src/commands/plugin.ts](../../../../packages/server/src/commands/plugin.ts) - rootOnly check on served HTTP plugin config writes"
  - "[code://packages/server/src/rootconfig.ts](../../../../packages/server/src/rootconfig.ts) - rootOnly check and replaced-mode preservation on root/configChanged"
  - "[code://packages/services/package.json](../../../../packages/services/package.json) - rootOnly marks on plainEnv, systemd.prefix, systemd.unitDir, and changeLog"
  - "[code://docs/plugins/PLUGINS.md](../../../../docs/plugins/PLUGINS.md) - rootOnly documentation"
---

Plugins can now mark sensitive options `rootOnly: true` in `optionsSchema` so only the deployment connection token and the local terminal may change them.
Signed-in users (even holding `*:*`, `plugin:options`, or `config:write`) and plugin connections are refused across every remote write surface while still able to edit sibling options.

## What was built

- [`code://packages/server/src/readonly.ts`](../../../../packages/server/src/readonly.ts) - parameterized the fail-closed JSON Schema walker for `readOnly` and `rootOnly` (`isRootOnlySchema`, `rootOnlyChangeIn`, `rootOnlyPathForKey`, `preserveRootOnly`).
- [`code://packages/sdk/src/types/host.ts`](../../../../packages/sdk/src/types/host.ts) and [`code://packages/sdk/src/host/actions.ts`](../../../../packages/sdk/src/host/actions.ts) - passed optional `caller?: ToolCaller` from `root/configChanged` to `RootConfigPort.write`.
- [`code://packages/server/src/pluginschannel.ts`](../../../../packages/server/src/pluginschannel.ts) and [`code://packages/server/src/commands/plugin.ts`](../../../../packages/server/src/commands/plugin.ts) - enforced `rootOnly: true` on `x-ahpd/plugins/options` and HTTP `plugin config set`/`unset` while allowing root, no-users hosts, and local CLI.
- [`code://packages/server/src/rootconfig.ts`](../../../../packages/server/src/rootconfig.ts) - enforced `rootOnly: true` on `root/configChanged`, carrying forward omitted root-only options under `replaced` mode for non-root callers.
- [`code://packages/services/package.json`](../../../../packages/services/package.json) - marked `plainEnv`, `systemd.prefix`, `systemd.unitDir`, and `changeLog` as `rootOnly: true`.
- [`code://docs/plugins/PLUGINS.md`](../../../../docs/plugins/PLUGINS.md) - documented `rootOnly: true` as an ahpd keyword read the same way as `readOnly`.

## Verified

- `vitest run` passed across `readonly.test.ts`, `plugin-config.test.ts`, `plugins-channel.test.ts`, `server-root-config.test.ts`, `schema-gaps.test.ts`, and `services-core.test.ts`.
- `node scripts/boundary.mjs`, `node scripts/sdk-range.mjs`, `node tools/i18n-check.mjs`, `tsc -p tsconfig.json --noEmit`, `vitepress build docs`, `lint-prose.mjs`, and `plans.mjs --all` all passed.

## Departures from the plan

- none.

## Left for later

- PR 2 will add `rootOnly: true` on `launchd.labelPrefix`, `launchd.agentDir`, and `launchd.logDir` when the `launchd` kind lands.
