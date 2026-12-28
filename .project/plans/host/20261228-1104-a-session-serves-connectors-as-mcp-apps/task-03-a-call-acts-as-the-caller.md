---
title: A call asks and acts as the caller
status: done
depends: [task-02-the-channel-lists-tools.md]
layer: sdk, server
refs:
  - "[code://packages/sdk/src/host/spawn.ts#L761-L790](../../../../packages/sdk/src/host/spawn.ts#L761-L790) - `hostToolCallAsks`"
  - "[code://packages/sdk/src/host/approvals.ts](../../../../packages/sdk/src/host/approvals.ts) - the `channel` source"
  - "[code://packages/server/src/commands/options.ts](../../../../packages/server/src/commands/options.ts) - the root key `connectorCallNotes`"
---

## Objective

`tools/call` runs one action as the caller, after the checks the brief names.
It asks where the agent's call would ask, and the agent hears of it only under `connectorCallNotes`.

## Files

- `UPDATE: packages/sdk/src/host/spawn.ts` - `hostToolCallAsks`, the agent's question for one host tool.
- `UPDATE: packages/sdk/src/host/approvals.ts` - the `channel` source, answered as a session's item, with the agent's options.
- `UPDATE: packages/sdk/src/host/chatactions.ts` - `keepGrant`, shared by the chat and the list.
- `UPDATE: packages/push/src/plugin.ts` - a channel's notice opens its session.
- `UPDATE: packages/sdk/src/host/connectorswitches.ts` - `note`, one more line for the next turn.
- `UPDATE: packages/sdk/src/host/tooling.ts` - `noteConnectorCall`.
- `UPDATE: packages/sdk/src/host/root.ts` - `connectorCallNotes` taken while the daemon runs.
- `UPDATE: packages/sdk/src/types/host.ts` - `HostOptions.connectorCallNotes`.
- `UPDATE: packages/sdk/src/types/audit.ts` - `via: 'channel'`.
- `UPDATE: packages/sdk/src/types/events.ts` - the `channel` source on the approval event.
- `UPDATE: packages/server/src/commands/options.ts` - the key and its flag.
- `UPDATE: packages/server/src/commands/run.ts` - hand the key to the host.
- `UPDATE: packages/server/src/config.ts` - the key in the file's type.
- `UPDATE: packages/server/src/rootconfig.ts` - `config:change`, and a live key.

## Steps

1. Refuse a caller without `mcp:call` on a host with people.
2. Read the agent's question with `hostToolCallAsks`: deny refuses, allow runs, ask waits.
3. Wait on the approvals list with source `channel`, owned by the session's owner, with the agent's options.
4. Keep the grant an answer picks with `keepGrant`, as the chat keeps it.
5. Run the action through `connectors.run` with the caller's principal and `via: 'channel'`.
6. Keep a note for the next turn where `connectorCallNotes` is on.

## Validation

- `packages/sdk/test/host-connector-mcp-channel.test.ts`, *a call over the channel* and *the agent hears of a call*.
- `packages/server/test/config-write-parity.test.ts` counts the new key.
- `packages/push/test/plugin.test.ts` tells a channel's item to the session's owner.

## Resume

Done on 2026-12-28.
