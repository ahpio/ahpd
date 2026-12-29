---
title: A connector's page is its settings file
status: done
depends:
  - task-06-a-connector-page-is-json.md
layer: sdk
refs:
  - "[code://packages/sdk/src/host/mcpchannel.ts#L130-L174](../../../../packages/sdk/src/host/mcpchannel.ts#L130-L174) - `connectorEntryName`, `connectorPage` and the fields the file takes"
  - "[code://packages/sdk/src/host/mcpchannel.ts#L227-L353](../../../../packages/sdk/src/host/mcpchannel.ts#L227-L353) - `updateAsked`, `editOf` and `write`, a save as `connector/update`"
  - "[code://packages/sdk/src/host/admission.ts#L460-L469](../../../../packages/sdk/src/host/admission.ts#L460-L469) - a write of the file is gated as `x-ahpd/invokeOperation`"
  - "[code://packages/sdk/src/connectors/channel.ts#L2781-L2792](../../../../packages/sdk/src/connectors/channel.ts#L2781-L2792) - `settings`, a record as a row shows it"
  - https://github.com/microsoft/vscode/blob/f5b2b95f/src/vs/platform/agentHost/common/agentHostFileSystemProvider.ts#L544-L556 - VS Code saves with one `resourceWrite`, UTF-8 and no `ifMatch`
---

## Objective

A connector's `.json` is its settings file, keyed under `servers.<name>` so VS Code's Edit Configuration finds it.
A save of the file is the connector's `connector/update`, with the same gate, checks and records.

## Files

- `UPDATE: packages/sdk/src/host/mcpchannel.ts` - the file, its `etag`, and the write that runs `connector/update`.
- `UPDATE: packages/sdk/src/host/admission.ts` - a write of the file asks what `x-ahpd/invokeOperation` asks.
- `UPDATE: packages/sdk/src/host/connectorswitches.ts` - the entry's `name` from `connectorEntryName`.
- `UPDATE: packages/sdk/src/connectors/channel.ts` - `settings`, and the update's id and channel URI exported.
- `UPDATE: packages/sdk/src/types/host.ts` - `connectors.settings`.
- `UPDATE: packages/server/src/commands/run.ts` - the daemon hands the host `settings`.
- `UPDATE: packages/sdk/test/host-connector-mcp-channel.test.ts` - the file, the gate, the refusals and VS Code's save.
- `UPDATE: docs/plugins/PLUGINS.md` - the settings file and a save of it.

## Steps

1. Answer the record's settings from the connectors channel, a secret as a row shows it.
2. Render the file as `servers.<name>`, with the entry's own name.
3. Say an `etag` of the text in the resolve, and no `mtime`.
4. Gate a write of the file as `x-ahpd/invokeOperation` with `connector/update` on the connector.
5. Parse the file, and refuse a changed id or adapter, an unknown key and a secret's value.
6. Run the update through the served command's `handle`, as the dispatcher runs it.

## Validation

- `packages/sdk/test/host-connector-mcp-channel.test.ts`, *a read of a connector*, checks the file, its key and a secret's reference.
- *a save of a connector's settings file* checks VS Code's save sequence, the gate, the secrets and each refusal.
- `pnpm typecheck`, `pnpm i18n`, `node tools/schema.mjs` and the full `pnpm test` pass.

## Resume

Done on 2026-12-29.
`connector/update` drops any `$secret` reference it is sent and keeps the stored one.
A save therefore refuses another reference, and the plan's *Resume state* holds the open question.
