---
title: The host call
status: done
depends: []
layer: "packages/sdk, packages/server"
refs:
  - "[code://packages/sdk/src/access/relay.ts](../../../../packages/sdk/src/access/relay.ts) - verifyProof and the delegation lookup"
  - "[code://packages/sdk/src/plugins/plugins.ts](../../../../packages/sdk/src/plugins/plugins.ts) - where PluginHost.secret checks the relay"
  - "[code://packages/sdk/src/host/spawn.ts](../../../../packages/sdk/src/host/spawn.ts) - the wrapper a plugin's resource provider write goes through"
---

## Objective

Give a plugin `host.delegate` and `host.undelegate`, guarded by a live proof, and hand a proof to a plugin's resource write and to a machine made for a session.

## Files

- `UPDATE: packages/sdk/src/types/host.ts` - `delegate` and `undelegate` on `PluginHost`, and a verify hook on the host options.
- `UPDATE: packages/sdk/src/plugins/plugins.ts` - implement both: verify the proof for `(plugin, owner)`, the subject prefix, the fixed grant list, idempotent add, removal of the plugin's own delegations by subject, nothing on a host without people.
- `UPDATE: packages/sdk/src/types/resources.ts` - an optional `proof` on a provider's `write`.
- `UPDATE: packages/sdk/src/host/spawn.ts` - pass the proof the host minted for the writer.
- `UPDATE: packages/sdk/src/types/computers.ts` - an optional `proof` on the machine source's ask.
- `UPDATE: packages/server/src/plugins.ts` - carry the users directory's delegation calls into the plugin host.
- `UPDATE: packages/server/src/commands/run.ts` - wire them.
- `CREATE: packages/sdk/test/plugin-delegate.test.ts` - every refusal and the idempotent add.
- `UPDATE: docs/plugins/PLUGINS.md` - the two calls and their limits.

## Steps

1. Add the types and the host options for verifying a proof and adding, listing and removing delegations.
2. Implement `delegate` and `undelegate` in the plugin host with the checks the plan's Answers list.
3. Mint a proof for the person on a plugin's resource write and a session's machine.
4. Wire the users directory in the server.
5. Write the tests and the docs.

## Validation

- `node tools/test-run.mjs sdk` and `node tools/test-run.mjs server` pass.
