---
title: A session not run lists its MCP servers - implemented
date: 2026-12-27
refs:
  - "[code://packages/sdk/src/host/spawn.ts](../../../../packages/sdk/src/host/spawn.ts)"
  - "[code://packages/sdk/src/host.ts](../../../../packages/sdk/src/host.ts)"
---

A session opened after a restart lists GitHub's MCP server, the host's own and its client plugins' as `stopped` before it runs.
Each row has the id its backend reports, so a switch made on it holds after the run.
The backend's report replaces the rows once the session runs.

## What was built

- [`code://packages/sdk/src/host/spawn.ts`](../../../../packages/sdk/src/host/spawn.ts) - `hostServersOf` and `unstartedMcpServers`.
- [`code://packages/sdk/src/host.ts`](../../../../packages/sdk/src/host.ts) - `laid` adds the rows to the backend's half.
- [`code://packages/sdk/src/types/agent.ts`](../../../../packages/sdk/src/types/agent.ts) - `Agent.mcpServerUri`.
- The Claude, ACP, pi and cofold backends name their URIs.

## Verified

- [`code://packages/sdk/test/unstarted-mcp-servers.test.ts`](../../../../packages/sdk/test/unstarted-mcp-servers.test.ts) - 10 cases.
- One case each in the ACP, Claude, cofold and pi backend tests.
- `pnpm build`, `pnpm typecheck` and `pnpm test`.

## Departures from the plan

- None.

## Left for later

- None.
