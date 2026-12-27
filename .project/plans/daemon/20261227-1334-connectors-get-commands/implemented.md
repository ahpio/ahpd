---
title: Connectors get commands from their operations - implemented
---

## What exists now

- `x-ahpd-connectors` lists `connector/create`, `connector/update`, `connector/check`, `connector/signin`, `connector/enable`, `connector/disable` and `connector/remove`. [`code://packages/sdk/src/connectors/channel.ts`](../../../../packages/sdk/src/connectors/channel.ts) exports the list as `connectorOperations()`.
- `ServedFacts.invoke` and `ServedFacts.records` come from `servedOperations` in [`code://packages/server/src/commands/served.ts`](../../../../packages/server/src/commands/served.ts).
- [`code://packages/server/src/commands/kinds.ts`](../../../../packages/server/src/commands/kinds.ts) declares `ahpd connector list` and one command for each operation, at the terminal and under `/api/connector/`.
- `connector/signin` and `connector signin` start a sign-in from the record, and `connector signin-finish` finishes it. Each row carries `rowOperations` with its own Edit and Sign in.
- ahpw has branch `feat/connector-row-operations`. There a row's own operation wins in `rowOperations()`, and Sign in opens the sign-in step in a dialog.

## What was verified

- `pnpm --filter @ahpd/sdk test` and `pnpm --filter @ahpd/server test`, with `packages/server/test/connector-commands.test.ts` new.
- `pnpm typecheck`, `node scripts/boundary.mjs` and `node tools/i18n-check.mjs`.
- By hand, against a daemon started in a temporary home with `httpApi` on: each command, a secret on standard input, the refusals, and `--remote`.

## Where it departed from the plan

- A removal asks for a confirmation, as every `remove` command of `@cofold/commands` does. A script passes `--yes`.
- A removal of an id the list does not hold says `connector/remove is not offered on <id> now`, the refusal of `x-ahpd/invokeOperation`.
