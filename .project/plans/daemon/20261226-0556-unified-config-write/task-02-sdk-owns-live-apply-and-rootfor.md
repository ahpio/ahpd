---
title: SDK owns hook, shared live-key apply, and rootFor projection
status: done
depends:
  - task-01-classification-and-shared-writer.md
layer: "sdk"
refs:
  - "[code://packages/sdk/src/types/host.ts#L1498-L1535](../../../../packages/sdk/src/types/host.ts#L1498-L1535) - RootConfigPort and RootConfigAnswer types"
  - "[code://packages/sdk/src/host/root.ts#L625-L660](../../../../packages/sdk/src/host/root.ts#L625-L660) - daemonKey and daemonHeld lookup"
  - "[code://packages/sdk/src/host/root.ts#L839-L945](../../../../packages/sdk/src/host/root.ts#L839-L945) - daemonValuesChanged and rootFor schema projection"
  - "[code://packages/sdk/src/host/actions.ts#L615-L755](../../../../packages/sdk/src/host/actions.ts#L615-L755) - WS root/configChanged routing and live daemon key updates"
---

## Objective

Extend `RootConfigPort` so WS routes every daemon-owned key to `port.write`, share live-key application across WS and HTTP, and project `rootOnly` to `readOnly` in `rootFor`.

## Files

- `UPDATE: packages/sdk/src/types/host.ts:1498-1535` - add optional `owns?(key: string): boolean` on `RootConfigPort` and `warnings?: string[]` on `RootConfigAnswer`.
- `UPDATE: packages/sdk/src/host/root.ts:625-945` - include `rootConfig.owns?.(key)` in `daemonKey`, apply live daemon keys in `daemonValuesChanged`, and project `rootOnly` to `readOnly` in `rootFor`.
- `UPDATE: packages/sdk/src/host/actions.ts:615-755` - route all owned daemon keys to `port.write`, log `answer.warnings`, skip unchanged non-`file-only` keys on `replace: true`, and call the shared live-key helper.

## Steps

1. Add `owns?(key: string): boolean` to `RootConfigPort` and `warnings?: string[]` to `RootConfigAnswer` in `packages/sdk/src/types/host.ts`.
2. Update `daemonKey(key)` in `packages/sdk/src/host/root.ts` to return true when `options.rootConfig?.owns?.(key) === true`.
3. Extract `applyLiveDaemonValues(touchedKeys, held)` covering every live daemon key (resetting defaults on unset and retooling sessions for `sessionTools`/`sessionToolsProviders`).
4. Call `applyLiveDaemonValues` from both `actions.ts` after `port.write` and `daemonValuesChanged()` in `root.ts` so HTTP writes take effect live.
5. Log every warning in `answer.warnings` through `log.warn` in `actions.ts`.
6. Update `rootFor` in `packages/sdk/src/host/root.ts` to recursively convert `rootOnly: true` into `readOnly: true` for non-root connections and strip `rootOnly` from the wire schema.
7. On `action.replace === true`, compare pushed values against the caller's shown root state so masked unchanged keys pass.

## Validation

- Run `./node_modules/.bin/vitest run packages/sdk/test/` and confirm all SDK root-config and projection tests pass.
- Run `./node_modules/.bin/tsc --noEmit -p packages/sdk/tsconfig.json` and confirm zero type errors.

## Resume

Completed on 2026-12-26 in `packages/sdk/src/types/host.ts`, `packages/sdk/src/host/root.ts`, and `packages/sdk/src/host/actions.ts`.

