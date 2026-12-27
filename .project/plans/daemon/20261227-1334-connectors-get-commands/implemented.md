---
title: Connectors get commands from their operations - implemented
---

## What exists now

- `x-ahpd-connectors` lists `connector/create`, `connector/update`, `connector/check`, `connector/signin`, `connector/enable`, `connector/disable` and `connector/remove`. [`code://packages/sdk/src/connectors/channel.ts`](../../../../packages/sdk/src/connectors/channel.ts) exports the list as `connectorOperations()`.
- `ServedFacts.invoke` and `ServedFacts.records` come from `servedOperations` in [`code://packages/server/src/commands/served.ts`](../../../../packages/server/src/commands/served.ts).
- [`code://packages/server/src/commands/kinds.ts`](../../../../packages/server/src/commands/kinds.ts) declares `ahpd connector list` and one command for each operation, at the terminal and under `/api/connector/`.
- `connector/signin` and `connector signin` start a sign-in from the record, and `connector signin-finish` finishes it. Each row carries `rowOperations` with its own Edit and Sign in.
- ahpw has branch `feat/connector-row-operations`. There a row's own operation wins in `rowOperations()`. Sign in opens the sign-in step in a dialog. Edit opens the Settings form in a dialog over the whole window.
- `x-ahpd/operationForm` answers one operation's form for the caller. The connectors channel gives `form`, which makes `owner` on `connector/create` and `connector/update` an `enum` of the owners the caller may name. On 2026-12-27 Softov chose to ask the host per form. The form is refused to anyone who could not run the operation. The root connection is offered every user and team. ahpw's operation dialog asks for the form before it draws.
- Softov tried Edit, its form and the dialogs in ahpw on 2026-12-27. A real Claude or Dev Tunnel sign-in through to the end was not tried.

## What was verified

- `pnpm --filter @ahpd/sdk test` and `pnpm --filter @ahpd/server test`, with `packages/server/test/connector-commands.test.ts` new.
- `pnpm typecheck`, `node scripts/boundary.mjs` and `node tools/i18n-check.mjs`.
- By hand, against a daemon started in a temporary home with `httpApi` on: each command, a secret on standard input, the refusals, and `--remote`.

## Where it departed from the plan

- A removal asks for a confirmation, as every `remove` command of `@cofold/commands` does. A script passes `--yes`.
- An operation on an id the list does not hold is refused as not found: `No <id> on x-ahpd-connectors://`, code -32001, which `/api` answers as 404. A channel says so through the new optional `holds` of an operation channel, which connectors and the lists channel give. Before, it read `<operation> is not offered on <id> now`.
