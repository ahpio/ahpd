---
title: The channel lists a connector's tools
status: done
depends: []
layer: sdk
refs:
  - "[code://packages/sdk/src/host/connectorswitches.ts#L230-L270](../../../../packages/sdk/src/host/connectorswitches.ts#L230-L270) - the entry a connector is listed with"
  - "[code://packages/sdk/src/host.ts#L818-L835](../../../../packages/sdk/src/host.ts#L818-L835) - the action a connection reads"
  - "[code://packages/sdk/src/host/routing.ts#L306-L330](../../../../packages/sdk/src/host/routing.ts#L306-L330) - the snapshot a connection reads"
---

## Objective

A client that declared `mcpApps` reads a `channel` and an `mcpApp` on each connector entry.
`tools/list` on the channel answers the connector's action tools, and every other method answers `-32601`.

## Files

- `UPDATE: packages/sdk/src/host/connectorswitches.ts:230-270` - `channel` while on and ready, and `mcpApp` always.
- `UPDATE: packages/sdk/src/host.ts` - `declaresMcpApps`, `withoutAppsFor` in `projectActionForClient`, and the route of an `mcp://` request.
- `UPDATE: packages/sdk/src/host/routing.ts:306-330` - `projectSnapshot` drops the two fields for a client without `mcpApps`.
- `UPDATE: packages/sdk/src/host/context.ts` - `declaresMcpApps` and `connectorChannel`.
- `UPDATE: packages/sdk/src/connectors/actions.ts` - `connectorTool`, one action as a tool of one connector.

## Steps

1. Add `channel` and `mcpApp` to `customizationOf`, with `channel` only while the connector is on and ready.
2. Read `mcpApps` from the capabilities the handshake keeps by client id.
3. Drop both fields in the snapshot and in each customization action for a client without `mcpApps`.
4. Route a request whose params name an `mcp://` channel to `connectorChannel.handle`, after the handshake.
5. Answer `tools/list` with `connectorTool` for each of the connector's actions.

## Validation

- `packages/sdk/test/host-connector-mcp-channel.test.ts`, *a connector's channel in a session*, checks the fields for each client.
- The same cases check the channel off and not ready, `-32601`, the tool list and the refusals.

## Resume

Done on 2026-12-28.
Task 05 removed steps 2 and 3 on 2026-12-29, so every client reads both fields.
