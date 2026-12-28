---
title: A connector's page is read
status: done
depends: []
layer: sdk
refs:
  - "[code://packages/sdk/src/host/mcpchannel.ts](../../../../packages/sdk/src/host/mcpchannel.ts) - `connectorPage` and the provider of `connectors://`"
  - "[code://packages/sdk/src/host/resourcemethods.ts#L70-L85](../../../../packages/sdk/src/host/resourcemethods.ts#L70-L85) - `storeFor`, which routes a scheme to its store"
  - "[code://packages/sdk/src/host/admission.ts](../../../../packages/sdk/src/host/admission.ts) - the gate asks a scheme's `authorize` before its grant"
---

## Objective

A read of `connectors://<adapter>/<id>` answers a Markdown page to a person who may read the connector.
Anybody else is refused with `-32009`.

## Files

- `CREATE: packages/sdk/src/host/mcpchannel.ts` - `connectorPage` and the provider, with `authorize` by `readsConnector`.
- `UPDATE: packages/sdk/src/host/resourcemethods.ts:70-85` - `storeFor` serves `connectors:` after a plugin's scheme.
- `UPDATE: packages/sdk/src/host/admission.ts` - the gate asks the page provider's `authorize`.
- `UPDATE: packages/sdk/src/connectors/actions.ts` - `actionsOf`, a connector's actions with their tool names.

## Steps

1. Write `connectorPage` with the title, the adapter, the account, the state and a table of the actions.
2. Serve it from a provider whose `authorize` and `read` both apply `readsConnector`.
3. Route the `connectors` scheme to the provider in `storeFor` and in the gate's `authorize` lookup.

## Validation

- `packages/sdk/test/host-connector-mcp-channel.test.ts`, *a read of a connector*, checks the page.
- The same cases check the refusals: another person, no `connector:list`, and a connector that is not there.

## Resume

Done on 2026-12-28.
