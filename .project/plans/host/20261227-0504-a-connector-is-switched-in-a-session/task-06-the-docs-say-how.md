---
title: The docs say how a connector is switched
status: done
depends: [task-05-the-agent-hears-a-switch.md]
layer: "docs"
refs:
  - "[code://docs/plugins/PLUGINS.md](../../../../docs/plugins/PLUGINS.md) - connectors and the session's `connectors` key"
  - "[code://docs/server/CONFIGURE.md](../../../../docs/server/CONFIGURE.md) - the root keys"
---

## Objective

The plugin docs say how a session lists and switches its connectors, and `sessionDefault`.
The server docs list `connectorSwitchNotes`.

## Files

- `UPDATE: docs/plugins/PLUGINS.md` - the switch, the scopes, who sees what, the alias, and `sessionDefault` on the put.
- `UPDATE: docs/server/CONFIGURE.md` - the `connectorSwitchNotes` row.
- `UPDATE: CHANGELOG.md` - an entry, where the repository keeps one.

## Steps

1. Write the section beside "A session names its connectors by alias".
2. Add the put's field to its row.
3. Add the root key's row.

## Validation

- `pnpm docs:build` or the docs check passes, where the repository has one.

## Resume

- Wrote *A session switches its connectors* in `docs/plugins/PLUGINS.md`, the put's `sessionDefault`, and the row in `docs/server/CONFIGURE.md`.
- The repository keeps release notes per minor release in `docs/updates/`, with no section for unreleased work, so no entry was added.
