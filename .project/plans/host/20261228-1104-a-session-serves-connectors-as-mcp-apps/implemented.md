---
title: A session serves its connectors as MCP Apps - implemented
date: 2026-12-28
refs:
  - "[code://packages/sdk/src/host/mcpchannel.ts](../../../../packages/sdk/src/host/mcpchannel.ts)"
---

A connector's path opens a page in a client, and a client that declared `mcpApps` lists and calls its tools over an `mcp://` channel.
A call from a client is the caller's own: gated, asked, run with their grants and audited with the session.

## What was built

- [`code://packages/sdk/src/host/mcpchannel.ts`](../../../../packages/sdk/src/host/mcpchannel.ts) - the page, the channel URI, the strip and the two methods.
- [`code://packages/sdk/src/host/connectorswitches.ts`](../../../../packages/sdk/src/host/connectorswitches.ts) - `channel` and `mcpApp` on each entry, and `note`.
- [`code://packages/sdk/src/host/spawn.ts`](../../../../packages/sdk/src/host/spawn.ts) - `hostToolCallAsks`.
- [`code://packages/sdk/src/host.ts`](../../../../packages/sdk/src/host.ts) - `declaresMcpApps`, the projection of an action, and the route of an `mcp://` request.
- [`code://packages/sdk/src/host/routing.ts`](../../../../packages/sdk/src/host/routing.ts) - the projection of a snapshot.
- [`code://packages/sdk/src/host/approvals.ts`](../../../../packages/sdk/src/host/approvals.ts) - the `channel` source.
- [`code://packages/server/src/commands/options.ts`](../../../../packages/server/src/commands/options.ts) - `connectorCallNotes`.

## Verified

- `packages/sdk/test/host-connector-mcp-channel.test.ts`: 14 cases, the rows of the plan's *Answers*.
- `pnpm typecheck`, `pnpm i18n` and `node tools/schema.mjs` pass, and 28 related test files pass.
- The full `pnpm test`: 833 files and 13032 tests pass, 2 files and 72 tests skipped.
- Not yet: Softov's VS Code check, in [connector-mcp-channel-checks.md](../../../pending/connector-mcp-channel-checks.md).

## Departures from the plan

- none.

## Left for later

- Part 2 and the open points - see [deferred.md](deferred.md).
