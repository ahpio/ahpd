---
title: The actions member, the narrowed tools and the refusal
status: done
depends: []
layer: "sdk and server"
refs:
  - "[code://packages/sdk/src/connectors/channel.ts#L850](../../../../packages/sdk/src/connectors/channel.ts#L850) - `supports`"
---

## Objective

`Adapter.actions?(connector)` decides which actions a connector runs, and the host offers and runs only those.

## Files

- `UPDATE: packages/sdk/src/types/connectors.ts` - `Adapter.actions`.
- `UPDATE: packages/sdk/src/plugins/validate.ts` - `actions` must be a function.
- `UPDATE: packages/sdk/src/connectors/channel.ts` - `supports`, and the refusal in `run`.
- `UPDATE: packages/sdk/src/connectors/actions.ts` - the narrowed aliases and ids.
- `UPDATE: packages/sdk/src/types/host.ts` - `connectors.supports`.
- `UPDATE: packages/sdk/src/host/tooling.ts` - hands `supports` to the session's tools.
- `UPDATE: packages/server/src/commands/run.ts` - hands the channel's `supports` to the host.
- `UPDATE: docs/plugins/PLUGINS.md` - the `actions` member and the checks of a call.

## Steps

1. Add the member and check it at registration.
2. Write `supports` in the channel, and refuse an action it does not name in `run`.
3. Narrow the session's aliases and the sessionless ids by `supports`.
4. Hand `supports` from the daemon to the host.

## Validation

- `packages/sdk/test/connector-own-actions.test.ts` - the channel, a session's tool, a tool with no session, and registration.

## Resume

Done, 2026-12-26.
