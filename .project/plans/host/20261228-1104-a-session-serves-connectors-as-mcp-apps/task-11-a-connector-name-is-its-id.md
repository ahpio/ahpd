---
title: A connector's name is its id
status: done
depends:
  - task-10-a-save-loses-no-secret.md
layer: sdk
refs:
  - "[code://packages/sdk/src/host/connectorswitches.ts#L229-L263](../../../../packages/sdk/src/host/connectorswitches.ts#L229-L263) - `customizationOf`, the entry's `name` and display name"
  - "[code://packages/sdk/src/host/mcpchannel.ts#L130-L148](../../../../packages/sdk/src/host/mcpchannel.ts#L130-L148) - `connectorDisplayName` and the file's key"
  - "[code://packages/sdk/src/host/mcpchannel.ts#L288-L297](../../../../packages/sdk/src/host/mcpchannel.ts#L288-L297) - a save refuses a key that is not the id"
  - https://github.com/microsoft/vscode/blob/f5b2b95f/src/vs/workbench/contrib/chat/browser/agentSessions/agentHost/agentHostCustomizationService.ts#L69-L73 - VS Code draws the display name where there is one
---

## Objective

A connector entry's `name`, and its settings file's key, is the connector's id, which never changes.
A client draws the title and the account from `vscode.mcpServerDisplayName`, as it did.

## Files

- `UPDATE: packages/sdk/src/host/connectorswitches.ts` - the entry's `name` is the id.
- `UPDATE: packages/sdk/src/host/mcpchannel.ts` - `connectorDisplayName`, the key, and the refusal of another key.
- `UPDATE: packages/sdk/test/host-connector-mcp-channel.test.ts` - the name, the key and a title change.
- `UPDATE: packages/sdk/test/host-connector-switches.test.ts` - the entry's `name`.
- `UPDATE: docs/plugins/PLUGINS.md` - the entry's fields and the file's key.

## Steps

1. Set the entry's `name` to the connector's id, and keep the display name in `_meta`.
2. Key the settings file by the id.
3. Refuse a save whose one key is not the id, naming the key found.

## Validation

- *a read of a connector* checks the entry's name, its display name and the key.
- *a save of a connector's settings file* checks a title change and a key that is not the id.
- `pnpm typecheck` and the full `pnpm test` pass.

## Resume

Done on 2026-12-29.
Toggles name the entry's `id`, decisions and bindings name the target, and the alias and the switch notes read the title.
No stored decision read the `name`, so none moves.
