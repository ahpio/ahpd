---
title: Servers listed before the run
status: done
depends: []
layer: "sdk, agent-claude, agent-acp, agent-pi, agent-cofold, docs"
refs:
  - "[code://packages/sdk/src/host/spawn.ts](../../../../packages/sdk/src/host/spawn.ts) - the start's servers, and the rows made from them"
  - "[code://packages/sdk/src/host.ts](../../../../packages/sdk/src/host.ts) - `laid` adds the rows"
---

## Objective

A session whose backend has not reported lists the servers a start would hand it, as `stopped`, under the ids its backend reports.

## Files

- `UPDATE: packages/sdk/src/types/agent.ts` - the optional `Agent.mcpServerUri(name)`.
- `UPDATE: packages/sdk/src/host/spawn.ts` - `hostServersOf`, shared with the start, and `unstartedMcpServers`.
- `UPDATE: packages/sdk/src/host.ts` - `laid` adds the rows to the backend's half.
- `UPDATE: packages/agent-claude/src/claude.ts` - `claude-internal:/mcp/<name>`, none for the two in-process servers.
- `UPDATE: packages/agent-acp/src/agent.ts` - `acp-internal:/mcp/<name>`, none for a server the agent starts on its own.
- `UPDATE: packages/agent-pi/src/agent.ts` - `pi-internal:/mcp/<name>`.
- `UPDATE: packages/agent-cofold/src/agent.ts` - `cofold-internal:/mcp/<name>`.
- `CREATE: packages/sdk/test/unstarted-mcp-servers.test.ts` - a restored session's rows, and the cases that list none.
- `UPDATE: docs/sdk/TOOLS.md` - a session lists its servers before it runs.
- `UPDATE: docs/sdk/AGENT.md` - the `mcpServerUri` row.

## Steps

1. Move the GitHub server and the record's names out of `spawn` into `hostServersOf`.
2. Write `unstartedMcpServers` from `hostServersOf`, `mcpFor` and `withoutSecondGitHubMcpServer`, without the vault.
3. Return no rows for a bare session, a running lead, a nested machine session, or a backend without `mcpServerUri`.
4. Add the rows in `laid` before `withEntries`, so the stored decisions apply to them.
5. Give each backend its `mcpServerUri`.
6. Test the rows, their replacement by the backend's report, and a switch made before the run.

## Validation

- `packages/sdk/test/unstarted-mcp-servers.test.ts` lists GitHub's server and a root server as `stopped`.
- The same file lists no GitHub server with `githubMcpServerEnabled: false`, and none without `mcpServerUri`.
- The same file checks the record's narrowing, the replacement with no duplicates, and a kept switch.
- The same file lists none for a bare, a running or a nested session.
- `agent-acp-github-mcp`, `agent-claude-first-send`, `agent-cofold-mcp`, `agent-pi-mcp` - each backend's URI is the one its row carries.
- `pnpm build`, `pnpm typecheck` and `pnpm test` pass.

## Resume

Done 2026-12-27.
