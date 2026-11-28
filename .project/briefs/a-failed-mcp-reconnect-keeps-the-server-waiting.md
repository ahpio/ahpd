---
title: A failed MCP reconnect keeps the server waiting
created: 2026-11-28
refs:
  - git://6e9bf9a94 - main when the facts were checked
  - "[code://packages/agent-claude/src/session/servers.ts#L792-L816](../../packages/agent-claude/src/session/servers.ts#L792-L816) - `authenticated`, which forgets the wait before the reconnect"
---

# A failed MCP reconnect keeps the server waiting

A Claude session's MCP server that a person signed in to shows as signed in only when it took the token.
Today a reconnect that fails leaves the server marked as signed in with no token, so nobody is asked to sign in again.
The goal: a failed reconnect leaves the server waiting for its sign-in, and the log says why.

## What ahpd has today

- `authenticated` at `servers.ts:792` puts the token in the server's `Authorization` header and calls `setMcpServers`.
- It then calls `wanted.delete(named)` at line 810 before `reconnectMcpServer(named)` at line 811.
- A reconnect that throws reaches `catch { return false; }` at line 813, with no log line. The server is no longer in `wanted`, so `awaiting()` does not list it and the host aims no later token at it.

## Who writes

No open PR on ahpio/ahpd and no other session's worktree changes `servers.ts` at 6e9bf9a94.
[an-mcp-token-renews-on-a-signed-in-server.md](an-mcp-token-renews-on-a-signed-in-server.md) and [an-expired-mcp-token-shows-on-its-server.md](an-expired-mcp-token-shows-on-its-server.md) change the same function.

## The change

- `authenticated` removes the server from `wanted` only after `reconnectMcpServer` resolves.
- A failure is logged at `warn` with the server's name and the error, and the server stays in `wanted`.
