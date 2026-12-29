---
title: A connector's page is JSON
status: done
depends:
  - task-05-vs-code-opens-a-connector.md
layer: sdk
refs:
  - "[code://packages/sdk/src/host/mcpchannel.ts#L104-L136](../../../../packages/sdk/src/host/mcpchannel.ts#L104-L136) - `CONNECTOR_PAGE_EXTENSION`, `connectorPageUri` and `connectorPage`"
  - "[code://packages/sdk/src/host/connectorswitches.ts#L236-L242](../../../../packages/sdk/src/host/connectorswitches.ts#L236-L242) - the entry's `uri`"
---

## Objective

A connector's entry names its page as `connectors://<adapter>/<id>.json`, and the page is JSON.
VS Code picks the format by the name, so it shows the page as JSON.

## Files

- `UPDATE: packages/sdk/src/host/mcpchannel.ts` - the page as JSON, its URI, and a page target that drops `.json`.
- `UPDATE: packages/sdk/src/host/connectorswitches.ts` - the entry's `uri` is the page URI; its `id` stays.
- `UPDATE: packages/sdk/test/host-connector-mcp-channel.test.ts` - the page, its URI and the plain form.
- `UPDATE: packages/sdk/test/host-connector-switches.test.ts` - the entry's `uri`.
- `UPDATE: docs/plugins/PLUGINS.md` - the entry's fields and the page.

## Steps

1. Make `connectorPage` answer JSON with the id, title, adapter, account, state and actions.
2. Serve it as `application/json`, for `<id>.json` and for the plain `<id>`.
3. Set the entry's `uri` to `connectorPageUri`, and keep its `id`.

## Validation

- `packages/sdk/test/host-connector-mcp-channel.test.ts`, *a read of a connector*, checks the URI, the JSON, the plain form and the refusals.
- `packages/sdk/test/host-connector-switches.test.ts` checks the entry and the toggles by `id`.

## Resume

Done on 2026-12-29.
