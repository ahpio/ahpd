---
title: Local terminal plugin config warns and writes when a plugin manifest cannot be read
status: accepted
date: 2026-12-24
refs:
  - "[code://packages/server/src/commands/plugin.ts#L569-L598](../../packages/server/src/commands/plugin.ts#L569-L598) - served writes fail closed on unreadable manifests while local terminal writes warn"
  - "[code://packages/server/test/plugin-config.test.ts#L139-L144](../../packages/server/test/plugin-config.test.ts#L139-L144) - terminal pre-configuration test for an uninstalled plugin"
---

## Context

`ahpd plugin config set` and `unset` refuse `readOnly: true` plugin options on both remote APIs and the local terminal.
When a plugin's manifest cannot be read from disk, remote writes over HTTP, `x-ahpd/plugins/options`, and `root/configChanged` fail closed so a broken path cannot bypass `readOnly: true`.
At the local terminal, operators sometimes pre-configure an uninstalled plugin in `config.json` before installing it.
The local OS user already has direct write access to `config.json`.

## Decision

When a plugin's manifest cannot be read, served writes (`POST /api/plugin/config/set`, `POST /api/plugin/config/unset`, `x-ahpd/plugins/options`, and `root/configChanged`) fail closed and refuse the change.
Local terminal `ahpd plugin config set` and `unset` still allow the write and print a warning stating that `readOnly` options were not checked.

## Consequences

Operators can keep pre-configuring uninstalled plugins from the local terminal without losing the warning that `readOnly` enforcement was skipped.
Remote callers cannot bypass `readOnly: true` through an unreadable manifest.
If strict terminal refusal is wanted later, this behavior can be tightened or put behind a host config option.

## Options

- **Fail closed at the local terminal too** - rejected because the local user already owns `config.json`, and failing closed breaks pre-configuring uninstalled plugins.
- **Add a host config switch now** - deferred because no caller needs strict terminal refusal today. This decision records the seam for a future switch.
