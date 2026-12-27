---
title: A session lists its connectors as MCP servers
status: done
depends: [task-01-the-store-keeps-a-default.md, task-02-a-ref-carries-state-and-default.md]
layer: "sdk"
refs:
  - "[code://packages/sdk/src/host/tooling.ts](../../../../packages/sdk/src/host/tooling.ts) - `sessionBindings` and `publishSessionCustomizations`"
  - "[code://packages/sdk/src/host.ts](../../../../packages/sdk/src/host.ts) - `laid`"
---

## Objective

Each connector the session's owner may read is one `mcpServer` customization in the session, with its decisions.
The session's bindings hold each one that is on, under an alias.

## Files

- `CREATE: packages/sdk/src/host/connectorswitches.ts` - the listing, the entries, the aliases, the customizations and the bindings.
- `UPDATE: packages/sdk/src/host/tooling.ts` - build the switches, lay them over `sessionBindings`, publish them.
- `UPDATE: packages/sdk/src/host/context.ts` - the switches on the host context.
- `UPDATE: packages/sdk/src/host.ts` - `laid` appends the connectors.
- `CREATE: packages/sdk/test/host-connector-switches.test.ts` - the cases.

## Steps

1. List the refs the owner reads, none for a plugin's session.
2. Give each an alias: the start map's, or its title as a slug, or its id.
3. Resolve its entries: the session's own, the folder's, the global one, and a global off for a default of off.
4. Build the customization from the ref, the adapter's icons and the entries.
5. Lay the connectors after the backend's and the clients' customizations.
6. Add the ones that are on to `sessionBindings`, and drop a start binding the session switched off.

## Validation

- Listing by reader: own, team, host's, root and a host with no users see their own; another person's is hidden.
- Default on, and a connector's own default off.
- The start `connectors` map still binds and shows on.
- A bot session gets no switch.

## Resume

- Built `connectorSwitches` in `packages/sdk/src/host/connectorswitches.ts`, wired into `sessionBindings`, `laid` and `publishSessionCustomizations`. A state that holds no list is given one where the session lists a connector.
- Found: a ref's state was stale where no client held the list.
  The channel now keeps the last records, reads the state when asked, and compares the refs after every refresh.
- `connector-actions.test.ts`: the case of a session that binds nothing now puts its connector with `sessionDefault: off`.
- Tests: `packages/sdk/test/host-connector-switches.test.ts`.
