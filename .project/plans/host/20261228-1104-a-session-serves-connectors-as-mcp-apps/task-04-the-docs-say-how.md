---
title: The docs say how a client reads and calls a connector
status: done
depends: [task-03-a-call-acts-as-the-caller.md]
layer: docs
refs:
  - "[code://docs/plugins/PLUGINS.md](../../../../docs/plugins/PLUGINS.md) - the connectors section"
  - "[code://docs/server/CONFIGURE.md](../../../../docs/server/CONFIGURE.md) - the daemon keys"
---

## Objective

The docs say what a client reads at a connector's path and over its channel, and who may call.

## Files

- `UPDATE: docs/plugins/PLUGINS.md` - *A client reads a connector and calls its tools*, the two entry fields, the approvals row and the audit `via`.
- `UPDATE: docs/server/CONFIGURE.md` - the `connectorCallNotes` row.
- `UPDATE: .project/pending/release-0-19-notes.md` - a Connectors bullet.
- `CREATE: .project/pending/connector-mcp-channel-checks.md` - the VS Code check.

## Steps

1. Write the section under the connectors in `PLUGINS.md`.
2. Add the key's row to `CONFIGURE.md`.
3. Add the release bullet and the check list.

## Validation

- `node .agents/skills/do-spec/scripts/lint-prose.mjs` on the files written.

## Resume

Done on 2026-12-28.
