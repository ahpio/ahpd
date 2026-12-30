---
title: A channel says its tools moved
status: done
depends:
  - task-11-a-connector-name-is-its-id.md
layer: sdk
refs:
  - "[code://packages/sdk/src/host/mcpchannel.ts#L410-L456](../../../../packages/sdk/src/host/mcpchannel.ts#L410-L456) - `listed`, which compares each channel's tools and says `list_changed`"
  - "[code://packages/sdk/src/host/connectorswitches.ts#L256-L275](../../../../packages/sdk/src/host/connectorswitches.ts#L256-L275) - `listChanged: true`, and `customizationsOf` handing each listing to the channel"
  - "[code://packages/sdk/src/connectors/channel.ts#L748-L776](../../../../packages/sdk/src/connectors/channel.ts#L748-L776) - `offeredBy`, and the actions each connector runs in the references' key"
  - "[code://packages/sdk/src/connectors/channel.ts#L1614-L1620](../../../../packages/sdk/src/connectors/channel.ts#L1614-L1620) - a put says its connectors once, after the open"
  - "[code://packages/sdk/src/host.ts#L2460-L2466](../../../../packages/sdk/src/host.ts#L2460-L2466) - a plugin fold lists every session's connectors again"
  - https://github.com/microsoft/agent-host-protocol/blob/47e5e833/docs/specification/mcp-channel.md - `notifications/tools/list_changed` when `listChanged` is `true`
  - https://github.com/microsoft/vscode/blob/f5b2b95f/src/vs/workbench/contrib/mcp/browser/mcpToolCallUI.ts#L174-L202 - VS Code hands a channel's notification to an MCP App open on it
  - https://github.com/microsoft/vscode/blob/f5b2b95f/src/vs/workbench/contrib/chat/browser/aiCustomization/toolsListWidget.ts#L1116-L1130 - the Tools page lists a server's tools once
---

## Objective

A connector's channel says `notifications/tools/list_changed` when what its `tools/list` answers moves.
Its entry advertises `serverTools: { listChanged: true }`.

## Files

- `UPDATE: packages/sdk/src/host/connectorswitches.ts` - `listChanged: true`, and each listing handed to the channel.
- `UPDATE: packages/sdk/src/host/mcpchannel.ts` - `listed`, `forget`, and the notice to each connection that may read.
- `UPDATE: packages/sdk/src/host/tooling.ts` - the switches' `listed`, and `forget` when a session goes.
- `UPDATE: packages/sdk/src/host.ts` - `replace` lists every session's connectors again.
- `UPDATE: packages/sdk/src/connectors/channel.ts` - the actions each connector runs in the references' key, and one `onRefs` for each put.
- `UPDATE: packages/sdk/test/host-connector-mcp-channel.test.ts` - *a channel's tool list that moves*.
- `UPDATE: packages/sdk/test/host-connector-switches.test.ts` - the entry's `mcpApp`.
- `UPDATE: docs/plugins/PLUGINS.md` - the entry's `mcpApp`, and when the notice is sent.

## Steps

1. Advertise `listChanged: true` on each connector entry.
2. Compare each channel's `tools/list` answer at each listing of a session's connectors, with a closed channel as one answer.
3. Send the notice, with the `channel` in its params, to each connection on the session that may read the connector.
4. Say a change of the actions a connector offers as a change of the connectors.
5. Say a put's connectors once, after it opens the connector, so a save keeps its channel.
6. List every session's connectors again after a plugin fold.

## Validation

- *a channel's tool list that moves* sends the notice for a config, a switch, the state and a plugin reload.
- It sends nothing for a title, the same save or a new connector.
- It sends nothing to a person who may not read the connector, or to a connection not on the session.
- `pnpm typecheck` and the full `pnpm test` pass.

## Resume

Done on 2026-12-29.
VS Code at `f5b2b95f` hands the notice to an MCP App open on the channel alone.
Its Tools page and its tool approvals list a server once, and list again only when the channel or the session moves.
