---
title: Enforce relay proof on sessions, list operations and vault reads
status: done
depends:
  - task-01-relay-authority-and-delegations.md
layer: "sdk"
refs:
  - "[code://packages/sdk/src/host.ts](../../../../packages/sdk/src/host.ts) - `createHost` and served method dispatch"
  - "[code://packages/sdk/src/host/sessionmethods.ts](../../../../packages/sdk/src/host/sessionmethods.ts) - `createSession` `ahpd.actsFor` check"
  - "[code://packages/sdk/src/kinds/operations.ts](../../../../packages/sdk/src/kinds/operations.ts) - `invokeOperation` and `OperationChannel`"
  - "[code://packages/sdk/src/lists/channel.ts](../../../../packages/sdk/src/lists/channel.ts) - `OperationCaller` construction"
  - "[code://packages/sdk/src/lists/processes.ts](../../../../packages/sdk/src/lists/processes.ts) - `ServedProcess` attribution"
  - "[code://packages/sdk/src/plugins/plugins.ts](../../../../packages/sdk/src/plugins/plugins.ts) - `PluginHost.secret` vault read"
---

## Objective

Wire the host's relay authority into `createHost`, mint per-call proofs on user calls into plugins, and enforce verified relays on `createSession`, `x-ahpd/invokeOperation` and `PluginHost.secret`.

## Files

- `UPDATE: packages/sdk/src/types/host.ts:2630-2720` - expose internal `verifyRelay` and `mintRelayProof` methods on `Host`.
- `UPDATE: packages/sdk/src/types/plugin.ts:620-640` - add optional `proof?: string` to `PluginMethod.handle`.
- `UPDATE: packages/sdk/src/types/lists.ts:15-260` - add `actor` and `proof` to `OperationCaller` and `actor` to `ListProcess`.
- `UPDATE: packages/sdk/src/types/vault.ts:45-54` - add optional `proof?: string` to `SecretWork`.
- `UPDATE: packages/sdk/src/host.ts:220-2920` - create `RelayAuthority`, pass per-call `proof` to plugin methods, and expose `verifyRelay` and `mintRelayProof` on `Host`.
- `UPDATE: packages/sdk/src/host/sessionmethods.ts:1515-1575` - verify `ahpd.actsFor` with `ahpd.actsForProof` or standing delegation before creating a session.
- `UPDATE: packages/sdk/src/kinds/operations.ts:220-470` - accept `relay` option on `invokeOperation`, verify `ahpd.actsFor`, check grants as the relayed person, and forward `actor` and `mintProof`.
- `UPDATE: packages/sdk/src/lists/channel.ts:545-610` - attach `actor` and plugin-scoped `proof` to frozen `OperationCaller`.
- `UPDATE: packages/sdk/src/lists/processes.ts:100-245` - record and surface `actor` alongside `startedBy` on `ServedProcess`.
- `UPDATE: packages/sdk/src/plugins/plugins.ts:1380-1965` - wire `verifyRelay` into `pluginHost` and enforce it in `host.secret` on hosts with users.

## Steps

1. Add `verifyRelay` and `mintRelayProof` to `Host`, `proof` to `PluginMethod.handle` and `SecretWork`, and `actor`/`proof` to `OperationCaller` and `ListProcess`.
2. Instantiate `createRelayAuthority` in `createHost`, pass `proof` on user calls to non-host served methods, and wire `relay` into session methods.
3. Call `relay.verify(plugin, checked.owner, proof)` in `createSession` when `options.users` exists, and refuse unverified claims with `-32009`.
4. Add relay verification and relayed grant checking to `invokeOperation.authorize` and `invokeOperation.handle`, passing `actor` and `mintProof` into `OperationChannel.run`.
5. Build frozen `OperationCaller` in `listChannel` with `actor` and a proof minted for the receiving plugin, and record `actor` in `processesChannel`.
6. Enforce `verifyRelay` in `PluginHost.secret` for `user:` and `team:` secrets when `hasUsers` is true.

## Validation

- Run `tsc -p packages/sdk` and confirm zero errors.
- Confirm `packages/sdk/test/list-caller.test.ts` and `packages/sdk/test/vault.test.ts` pass.

## Resume

Done on 2026-12-24. Enforced relay proof on `createSession`, `x-ahpd/invokeOperation` and `PluginHost.secret`, and added `actor` and `proof` to `OperationCaller` and `ServedProcess`.
