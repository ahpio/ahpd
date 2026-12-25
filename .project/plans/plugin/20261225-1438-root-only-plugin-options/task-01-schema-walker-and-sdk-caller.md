---
title: Generalize schema walker and plumb RootConfigPort caller
status: done
depends: []
layer: "sdk and server"
refs:
  - "[code://packages/server/src/readonly.ts](../../../../packages/server/src/readonly.ts) - readOnly schema walker to generalize"
  - "[code://packages/sdk/src/types/host.ts#L1498-L1515](../../../../packages/sdk/src/types/host.ts#L1498-L1515) - RootConfigPort interface"
  - "[code://packages/sdk/src/host/actions.ts#L620-L650](../../../../packages/sdk/src/host/actions.ts#L620-L650) - RootConfigPort.write call site"
---

## Objective

Reuse the existing fail-closed JSON Schema walker in `packages/server/src/readonly.ts` for the chosen root-only marker and pass optional caller identity to `RootConfigPort.write` from `@ahpd/sdk`.

## Files

- `UPDATE: packages/server/src/readonly.ts` - generalize the marker walker and preservation helpers to support both `readOnly` and the chosen root-only marker with one shared implementation.
- `UPDATE: packages/sdk/src/types/host.ts:1498-1515` - add optional `caller?: ToolCaller` parameter to `RootConfigPort.write`.
- `UPDATE: packages/sdk/src/host/actions.ts:625-645` - pass the connection's `principal` and `root` flag to `port.write(theirs, caller)`.

## Steps

1. Parameterize the internal walker in `packages/server/src/readonly.ts` by boolean marker name, keeping `UNRESOLVABLE_REF` fail-closed for both markers.
2. Export root-only helpers (`isRootOnlySchema`, `rootOnlyChangeIn`, `rootOnlyPathForKey`, `preserveRootOnly`) built on the shared walker.
3. Add optional `caller?: ToolCaller` to `RootConfigPort.write` in `packages/sdk/src/types/host.ts`.
4. Pass connection caller details to `port.write` in `packages/sdk/src/host/actions.ts`.

## Validation

- Run `tsc -p packages/sdk` and `tsc -p packages/server`.
- Run `vitest run packages/server/test/readonly.test.ts`.

## Resume

Done.
Parameterized `packages/server/src/readonly.ts` for both `readOnly` and `rootOnly`, and added optional `caller?: ToolCaller` to `RootConfigPort.write` in `@ahpd/sdk`.
