---
title: The docs say how a connector is managed from a shell
status: done
depends: [task-03-connector-commands.md]
layer: docs
refs:
  - "[code://docs/server/GATEWAY.md](../../../../docs/server/GATEWAY.md) - adding a provider"
---

## Objective

`GATEWAY.md` shows `ahpd connector create` beside `x-ahpd/connectors/put`, and the brief records the plan.

## Files

- `UPDATE: docs/server/GATEWAY.md` - the commands, in *Adding a provider*.
- `UPDATE: .project/briefs/each-kind-gets-commands-from-its-operations.md` - name this plan.

## Steps

1. Add the shell form of each example connector to *Adding a provider*.
2. Say that the command needs `httpApi`.
3. Name this plan in the brief's refs.

## Validation

- Run `pnpm docs:build`, and expect no error.

## Resume

Done 2026-12-27. `docs/plugins/PLUGINS.md` names the six operations too. The docs build was not run.
