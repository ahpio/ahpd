---
title: A failed reconnect keeps the wait
status: todo
depends: []
layer: "agent-claude"
refs:
  - "[code://packages/agent-claude/src/session/servers.ts#L806-L814](../../../../packages/agent-claude/src/session/servers.ts#L806-L814) - the reconnect and its silent catch"
---

## Objective

A server stays in `wanted` until its reconnect succeeds, and a failure is logged with its name.

## Files

- `UPDATE: packages/agent-claude/src/session/servers.ts:806-814` - `wanted.delete` moves after `reconnectMcpServer`, and the catch logs at `warn`.
- `CREATE: packages/agent-claude/test/agent-claude-mcp-sign-in.test.ts` - a reconnect that throws.

## Steps

1. Move `wanted.delete(named)` after `await to.reconnectMcpServer(named)`.
2. Log the error with the server name at `warn` in the catch.
3. Write the test with a scripted SDK whose `reconnectMcpServer` throws.

## Validation

- `agent-claude-mcp-sign-in.test.ts`: after a failed reconnect, `awaiting()` still lists the resource.

## Resume

