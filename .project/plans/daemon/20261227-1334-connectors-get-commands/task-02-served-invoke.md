---
title: A served command runs an operation as its caller
status: done
depends: [task-01-connector-operations.md]
layer: server
refs:
  - "[code://packages/server/src/commands/served.ts](../../../../packages/server/src/commands/served.ts) - `ServedFacts`"
  - "[code://packages/server/src/commands/run.ts](../../../../packages/server/src/commands/run.ts) - `facts` and `operationCommand`"
---

## Objective

`ServedFacts.invoke` runs one operation of a channel as the `/api` caller.
`ServedFacts.records` reads a channel's records as that caller sees them.

## Files

- `UPDATE: packages/server/src/commands/served.ts` - `invoke` and `records` on `ServedFacts`.
- `UPDATE: packages/server/src/commands/run.ts` - wire both to `operationCommand` and to the connectors channel.

## Steps

1. Add `invoke(params, actor)` to `ServedFacts`, which answers what the operation answers.
2. Read the deployment token as no reader, as the root connection is over AHP.
3. Refuse with 403 when `operationCommand.authorize` refuses, and run `operationCommand.handle` otherwise.
4. Add `records(channel, actor)`, which reads the channel's snapshot for that reader under a one-time client id.
5. Wire both in `run.ts`, for the daemon's own operation channels.

## Validation

- `packages/server/test/connector-commands.test.ts` covers both through the commands of task 03.

## Resume

Done 2026-12-27. Both live in `servedOperations` in `served.ts`, so the daemon and the test wire the same code. `run.ts` reads it through a closure, because the operation command is built after the facts.
