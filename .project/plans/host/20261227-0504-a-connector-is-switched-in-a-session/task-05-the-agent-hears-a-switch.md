---
title: The agent hears a switch when the host says so
status: done
depends: [task-04-a-switch-binds-a-connector.md]
layer: "sdk, server"
refs:
  - "[code://packages/sdk/src/host/tooling.ts#L3880-L3917](../../../../packages/sdk/src/host/tooling.ts#L3880-L3917) - `turnInstructions`"
  - "[code://packages/server/src/rootconfig.ts](../../../../packages/server/src/rootconfig.ts) - the key classes and the live keys"
---

## Objective

With `connectorSwitchNotes` on, a session's next turn tells the agent which connectors were switched on or off since its last turn.
Off, the default, the agent is told nothing.

## Files

- `UPDATE: packages/sdk/src/types/host.ts` - `connectorSwitchNotes` on `HostOptions`.
- `UPDATE: packages/sdk/src/host/context.ts` - the value the host reads.
- `UPDATE: packages/sdk/src/host/spawn.ts` - its start value.
- `UPDATE: packages/sdk/src/host/root.ts` - take a change while the daemon runs.
- `UPDATE: packages/sdk/src/host/tooling.ts` - the notes join the turn's instructions.
- `UPDATE: packages/server/src/commands/options.ts` - the field and its default.
- `UPDATE: packages/server/src/config.ts` - the file's type.
- `UPDATE: packages/server/src/rootconfig.ts` - `config:change`, and live.
- `UPDATE: packages/server/src/commands/run.ts` - hand it to the host.
- `UPDATE: packages/server/test/config-write-parity.test.ts` - its sample value.

## Steps

1. Declare the key in the server beside `steerReadBack`, with the same parts.
2. Hand it to the host, and take a change live.
3. Keep a note for each connector whose binding moved, when the key is on.
4. Say the notes once, on the next turn.

## Validation

- A switch with the key off leaves no instruction; with it on, the next turn carries one note.

## Resume

- Built `connectorSwitchNotes` as `steerReadBack` is built, a boolean and a flag. The notes join `turnInstructions`.
- `config-write-parity.test.ts`: the sample value, and 41 `config:change` keys.
