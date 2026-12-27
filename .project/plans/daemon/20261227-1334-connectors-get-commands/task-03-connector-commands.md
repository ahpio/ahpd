---
title: ahpd connector manages connectors at the terminal and over /api
status: done
depends: [task-02-served-invoke.md]
layer: server
refs:
  - "[code://packages/server/src/commands/teams.ts](../../../../packages/server/src/commands/teams.ts) - a small group of declarations served and local"
  - "[code://packages/server/src/commands/plugin.ts#L188-L232](../../../../packages/server/src/commands/plugin.ts#L188-L232) - the call to the recorded daemon's `/api`"
---

## Objective

`ahpd connector list|create|update|remove|enable|disable|check` runs at the terminal against the recorded daemon, and is served under `/api/connector/`.

## Files

- `CREATE: packages/server/src/commands/kinds.ts` - the bridge from a kind's operations to commands, and the connector kind.
- `UPDATE: packages/server/src/commands/registry.ts` - declare the connector commands at the terminal.
- `UPDATE: packages/server/src/commands/served.ts` - serve the connector commands.
- `CREATE: packages/server/test/connector-commands.test.ts` - the commands served and at the terminal.

## Steps

1. Write `declareKind(registry, kind, served)`, which declares one command for each operation of the kind and one `list`.
2. Take the command's summary from the operation's label and description, and its scope from the operation's grant.
3. Take `:id` on the line for an operation on one record.
4. Take `--adapter`, `--owner`, `--title`, `--tag`, `--set KEY=VALUE`, `--config JSON` and `--secret FIELD` for create and update.
5. Serve each command through `ServedFacts.invoke`, and `list` through `ServedFacts.records`.
6. At the terminal, read a `--secret` value from standard input, and post the input to the recorded daemon's `/api`.
7. Refuse at the terminal with a line that names `httpApi` when the record has no API.
8. Print a row as its id, adapter, owner, state and title.

## Validation

- `packages/server/test/connector-commands.test.ts`: create, list, update, check, disable, enable and remove served, with a person's grants and with the deployment token.
- `pnpm --filter @ahpd/server test` passes.

## Resume

Done 2026-12-27. The removal asks for a confirmation through `@cofold/commands`, so a script passes `--yes`. Checked by hand against a running daemon: create, list, update, check, disable, enable, remove, a secret on standard input, and `--remote`.
`--from-file` was added after, on 2026-12-27: the record as JSON or YAML, read at the terminal, with the flags over it. A required field is asked after the file is read, and the default owner is applied after it too, so a file's owner wins.
