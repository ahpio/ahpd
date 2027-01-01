---
title: A definition is served as lists while the daemon runs
status: done
depends: []
layer: "@ahpd/sdk, @ahpd/server"
refs:
  - "[code://packages/sdk/src/collections/collections.ts](../../../../packages/sdk/src/collections/collections.ts) - the manager"
---

## Objective

A row of `x-ahpd-collections://` makes, changes, archives and deletes lists, and the daemon serves each one with no restart.

## Files

- `CREATE: packages/sdk/src/collections/definition.ts` - the format and its checks.
- `CREATE: packages/sdk/src/collections/collections.ts` - the manager, the managed kind, the list of definitions.
- `UPDATE: packages/sdk/src/host.ts` - `portMoved` ignores a scheme that starts with `col-`.
- `UPDATE: packages/sdk/src/plugins/validate.ts` - `col-` is reserved to the daemon.
- `UPDATE: packages/server/src/commands/run.ts` - create the manager, share its lists and grants with the base, fold a change.

## Steps

1. Write the checks and the manager.
2. Serve the lists and grants as objects the base reads on every fold.
3. Fold a change into the running host.

## Validation

- `packages/sdk/test/collections.test.ts`: 9 cases.
- A real daemon: create, read a row, run an operation, restart, archive.

## Resume

Done 2027-01-01.
