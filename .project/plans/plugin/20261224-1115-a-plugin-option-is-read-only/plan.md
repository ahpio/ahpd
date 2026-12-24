---
title: A plugin option is read only from the file
domain: plugin
status: built
priority: high
created: 2026-12-24
revalidated: 2026-12-24
changes:
  - specs/configuration.md
decisions:
  - decisions/terminal-plugin-config-allows-unreadable-manifest.md
refs:
  - git://d89ae4ba8 - the brief a-plugin-option-is-read-only-from-the-file
  - "[code://packages/server/src/plugins.ts#L1349-L1375](../../../../packages/server/src/plugins.ts#L1349-L1375) - `optionsSchemaOf` and `schemaOf`"
  - "[code://packages/server/src/commands/plugin.ts#L521-L678](../../../../packages/server/src/commands/plugin.ts#L521-L678) - `plugin config`, `config set` and `config unset` over CLI and HTTP"
  - "[code://packages/server/src/pluginschannel.ts#L755-L820](../../../../packages/server/src/pluginschannel.ts#L755-L820) - `x-ahpd/plugins/options` AHP command"
  - "[code://packages/server/src/rootconfig.ts#L140-L170](../../../../packages/server/src/rootconfig.ts#L140-L170) - `conforming` keeps `readOnly` on root config properties"
  - "[code://packages/server/src/rootconfig.ts#L294-L456](../../../../packages/server/src/rootconfig.ts#L294-L456) - `pluginKey` and `root/configChanged` writes for `plugins.<name>`"
  - "[code://packages/server/src/commands/config.ts#L222-L260](../../../../packages/server/src/commands/config.ts#L222-L260) - `config set` and `config unset` already refuse `plugins`"
---

## Goal

A plugin can mark an option in `optionsSchema` as `readOnly: true` so that only edits to the configuration file on disk can change it.
Every command and channel that writes plugin options refuses changes to a marked option while keeping sibling options editable.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `grep -rn "setPluginOption\|\.options\b\|writeEntry\|editEntry" packages/server/src/` - found three write paths for plugin options: `plugin config set|unset`, `x-ahpd/plugins/options`, and `root/configChanged` on `plugins.<name>`.
- `grep -rn "readOnly" packages/*/package.json packages/server/src/ packages/sdk/src/` - confirmed `rootconfig.ts` already keeps `readOnly` in `conforming()` and no existing plugin uses `readOnly` in `optionsSchema`.

### Runtime path

```
CLI / HTTP / AHP write -> load optionsSchema (loaded or manifest) -> readOnly check -> refuse or write config.json
```

### Gaps

- None of the three plugin option write paths checks `readOnly: true` on `optionsSchema`.
- `plugin config set|unset` and `root/configChanged` skip reading the manifest schema when a plugin is disabled.
- `rootConfigWrite: 'replaced'` in `rootconfig.ts` would drop an omitted `readOnly` option unless preserved.
- `x-ahpd/plugins/options` swallows manifest read errors instead of failing closed.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Mark file-only plugin options with standard JSON Schema `readOnly: true` in `optionsSchema` | User, 2026-12-24, confirmed standard `readOnly: true` with no extra `cliOnly` keyword | 01 |
| Refuse `readOnly: true` options on both remote calls and local CLI (`plugin config set|unset`) | User, 2026-12-24, chose option 1: refuse at the local terminal too so only manual edits to `config.json` change them | 01 |
| Allow `root/configChanged` saves of sibling options when every `readOnly` option stays unchanged, and preserve omitted `readOnly` options under `replaced` mode | (defaulted: preserves UI form round-trips for sibling options while refusing any add, edit or removal of a `readOnly` option) | 01 |
| Check the manifest schema even when a plugin is disabled, walk nested schemas (`allOf`, `anyOf`, `oneOf`, local `$ref` with fail-closed on unresolvable `$ref`), and fail closed on remote writes when the schema cannot be read | (defaulted: closes disabled-plugin, nested-object, combinator/$ref, and unreadable-manifest bypasses) | 01 |
| Local terminal `plugin config set` and `unset` warn and allow writes when a plugin's manifest cannot be read | User, 2026-12-24, asked to record as [terminal-plugin-config-allows-unreadable-manifest](../../../decisions/terminal-plugin-config-allows-unreadable-manifest.md) | 01 |

## Proposed architecture

- **Data flow** - `readonly.ts` provides generic JSON Schema helpers (`isReadOnlySchema`, `readOnlyChangeIn`, `readOnlyPathForKey`, `preserveReadOnly`) and `plugins.ts` provides `optionsSchemaOfSync`, shared by all three write paths.
- **Event flow** - No new events; a refused write throws before `config.json` is written or plugins are applied.
- **State flow** - `x-ahpd-plugins` and `rootconfig.ts` expose `readOnly: true` on option properties so clients render them locked.
- **Layer responsibilities** - `packages/server`: generic JSON Schema `readOnly` helpers in `readonly.ts`, manifest lookup in `plugins.ts`, and enforcement in `commands/plugin.ts`, `pluginschannel.ts`, and `rootconfig.ts`.
- **Source-of-truth files** - [`code://packages/server/src/readonly.ts`](../../../../packages/server/src/readonly.ts), [`code://packages/server/src/plugins.ts`](../../../../packages/server/src/plugins.ts), [`code://packages/server/src/commands/plugin.ts`](../../../../packages/server/src/commands/plugin.ts), [`code://packages/server/src/pluginschannel.ts`](../../../../packages/server/src/pluginschannel.ts), [`code://packages/server/src/rootconfig.ts`](../../../../packages/server/src/rootconfig.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - Enforce read-only plugin options](task-01-enforce-read-only-options.md) | done | - |
| [02 - Add tests and update docs](task-02-tests-and-docs.md) | done | 01 |

## Risks and tradeoffs

- Disabled plugin tests - `plugin-config.test.ts` expects disabled plugins never to be imported and to keep masking values on `show`. Reading only the manifest via `optionsSchemaOf` imports no code and preserves `show` masking.
- Uninstalled plugin at the terminal - `plugin-config.test.ts` expects local CLI `plugin config set` to write unchecked when a plugin cannot be resolved. Fail closed on served HTTP, `x-ahpd/plugins/options`, and `root/configChanged`, while preserving the local CLI warning for unresolved plugins.

## Resume state

- **Done so far:** Tasks 01 and 02 completed 2026-12-24; see [implemented.md](implemented.md).
- **Next action:** None; plan is built.
- **Watch out for:** Do not break `plugin-config.test.ts` disabled-plugin and unresolved-plugin terminal cases, or `server-root-config.test.ts` `plugin-unchecked` disabled case.

## Final verification checklist

- [x] `readonly.ts` exports generic `isReadOnlySchema`, `readOnlyChangeIn`, `readOnlyPathForKey`, and `preserveReadOnly`, and `plugins.ts` exports `optionsSchemaOfSync`.
- [x] `plugin config set|unset` refuses `readOnly: true` on CLI and HTTP, including disabled plugins and nested keys.
- [x] `x-ahpd/plugins/options` refuses `readOnly: true` on set and unset, and fails closed when manifest cannot be read.
- [x] `root/configChanged` refuses changes to `readOnly: true` options, allows unchanged sibling saves, and preserves omitted `readOnly` options under `replaced` mode.
- [x] All server tests, `boundary.mjs`, `tsc`, `lint-prose.mjs`, and `vitepress build docs` pass.
