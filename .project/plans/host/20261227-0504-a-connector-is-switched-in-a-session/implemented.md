---
title: A connector is switched on or off in a session - implemented
date: 2026-12-27
refs:
  - git://fb8fa22aa
  - "[code://packages/sdk/src/host/connectorswitches.ts](../../../../packages/sdk/src/host/connectorswitches.ts)"
---

Each connector a session's owner may read is an MCP server customization in the session, with a switch.
A connector that is on is bound under an alias, so its action tools are offered, and a switch moves that while the session runs.
The switch has the session, folder and global scopes, and a connector record may be off by default.

## What was built

- [`code://packages/sdk/src/host/connectorswitches.ts`](../../../../packages/sdk/src/host/connectorswitches.ts) - the listing, the aliases, the decisions, the customizations, the toggle, the refresh and the notes.
- [`code://packages/sdk/src/host/tooling.ts`](../../../../packages/sdk/src/host/tooling.ts) - `sessionBindings` lays the switches over the held bindings; the publish lists the connectors; the notes join a turn.
- [`code://packages/sdk/src/host/chatactions.ts`](../../../../packages/sdk/src/host/chatactions.ts) - a connector's toggle goes to the switches.
- [`code://packages/sdk/src/host.ts`](../../../../packages/sdk/src/host.ts) - `laid` appends the connectors, and `Host.connectorsMoved`.
- [`code://packages/sdk/src/connectors/channel.ts`](../../../../packages/sdk/src/connectors/channel.ts) - `readsConnector`, `sessionDefault` on the put, and refs with a live state.
- [`code://packages/sdk/src/plugins/enablement.ts`](../../../../packages/sdk/src/plugins/enablement.ts) - a decision kept against a default.
- [`code://packages/server/src/commands/options.ts`](../../../../packages/server/src/commands/options.ts) - `connectorSwitchNotes`, and `onRefs` in `run.ts` calls `connectorsMoved`.

## Verified

- `packages/sdk/test/host-connector-switches.test.ts`: 13 cases, the rows of the plan's *Answers*.
- `pnpm build`, `pnpm typecheck` and `pnpm boundary` pass.
- The full `pnpm test`: 815 files and 12716 tests pass, 2 files and 71 tests skipped.
- Not yet: Softov's VS Code check, in [connector-switch-checks.md](../../../pending/connector-switch-checks.md).

## Departures from the plan

- A ref's state is read when the refs are asked for, not when the record was read.
  Where no client holds the list, a state read with the record would stay stale.
  The channel compares the refs after every refresh, so `onRefs` is called when a state moves.
- No release note: the repository writes one page per minor release in `docs/updates/`, at the release.

## Left for later

- Grouping the connectors, such as a plugin per adapter, once VS Code is seen to draw one.
- A connector's sign-in on its MCP server, as a bridge.
- A bot's session listing switches.
