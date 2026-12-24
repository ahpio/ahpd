---
title: A plugin option is read only from the file - implemented
date: 2026-12-24
refs:
  - git://d89ae4ba8
  - "[code://packages/server/src/readonly.ts](../../../../packages/server/src/readonly.ts)"
  - "[code://packages/server/src/plugins.ts](../../../../packages/server/src/plugins.ts)"
  - "[code://packages/server/src/commands/plugin.ts](../../../../packages/server/src/commands/plugin.ts)"
  - "[code://packages/server/src/pluginschannel.ts](../../../../packages/server/src/pluginschannel.ts)"
  - "[code://packages/server/src/rootconfig.ts](../../../../packages/server/src/rootconfig.ts)"
---

Plugins can now mark options `readOnly: true` in `optionsSchema` at any depth so only direct edits to `config.json` on disk can change them.
All three option write surfaces enforce the mark, including when a plugin is disabled, while exposing `readOnly: true` to clients and keeping sibling options editable.

## What was built

- [`code://packages/server/src/readonly.ts`](../../../../packages/server/src/readonly.ts) - generic JSON Schema `readOnly` helpers (`isReadOnlySchema`, `readOnlyChangeIn`, `readOnlyPathForKey`, `preserveReadOnly`). It supports `allOf`, `anyOf`, `oneOf`, and local `$ref`, failing closed on unresolvable `$ref`.
- [`code://packages/server/src/plugins.ts`](../../../../packages/server/src/plugins.ts) - `optionsSchemaOfSync`.
- [`code://.project/decisions/terminal-plugin-config-allows-unreadable-manifest.md`](../../../decisions/terminal-plugin-config-allows-unreadable-manifest.md) - decision recording why local terminal writes warn on unreadable manifests while remote writes fail closed.
- [`code://packages/server/src/commands/plugin.ts`](../../../../packages/server/src/commands/plugin.ts) - enforces `readOnly: true` on `plugin config set` and `unset` over CLI and HTTP, reads manifests when disabled, and fails closed over HTTP when unreadable.
- [`code://packages/server/src/pluginschannel.ts`](../../../../packages/server/src/pluginschannel.ts) - enforces `readOnly: true` with `REFUSED` (`-32009`) on `x-ahpd/plugins/options` set and unset, and fails closed when the manifest cannot be read.
- [`code://packages/server/src/rootconfig.ts`](../../../../packages/server/src/rootconfig.ts) - enforces `readOnly: true` on `root/configChanged`, allows unchanged sibling saves, preserves omitted `readOnly: true` options under `rootConfigWrite: 'replaced'`, and exposes manifest `readOnly` fields for disabled plugins.
- [`code://docs/plugins/PLUGINS.md`](../../../../docs/plugins/PLUGINS.md) and [`code://.project/specs/configuration.md`](../../../../.project/specs/configuration.md) - documentation and configuration spec scenario.

## Verified

- `readonly.test.ts`, `plugin-config.test.ts`, `plugins-channel.test.ts`, `server-root-config.test.ts`, `server-commands.test.ts`, `plugin-mask.test.ts`, `plugin-options.test.ts`, `teardown-check.test.ts`, and `strippable.test.ts`.
- `tsc -p tsconfig.json --noEmit`, `node scripts/boundary.mjs`, `lint-prose.mjs`, and `vitepress build docs`.

## Departures from the plan

- None.

## Left for later

- None.
