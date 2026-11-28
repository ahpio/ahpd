---
title: An expired MCP token shows on its server
created: 2026-11-28
refs:
  - git://6e9bf9a94 - main when the facts were checked
  - "[code://packages/sdk/src/host/handshake.ts#L207-L226](../../packages/sdk/src/host/handshake.ts#L207-L226) - `expireToken`, which tells the client and nobody else"
  - "[code://packages/agent-claude/src/session/servers.ts#L792-L818](../../packages/agent-claude/src/session/servers.ts#L792-L818) - the server's `Authorization` header, which stays after the token expires"
  - npm://@microsoft/agent-host-protocol@1.1.0 - `McpAuthRequiredReason.Expired`, "a previously valid token expired or was revoked"
---

# An expired MCP token shows on its server

When a client's token for an MCP server runs out, the server says it needs a new sign-in.
Today the client is told, but the Claude CLI keeps the expired token and the server still reads `ready`.
The goal: an expired token leaves the CLI, and the server reads `authRequired` with reason `expired`.

## What others do

AHP 1.1.0 has the state for it: an MCP server customization in `authRequired` carries a `reason`.
Its value `expired` is "a previously valid token expired or was revoked".

## What ahpd has today

- `expireToken` at `handshake.ts:207` deletes the token and sends `auth/required` with reason `expired` to the connection that pushed it.
- No backend is told. agent-claude keeps the token in the server's `Authorization` header, and the CLI sends it until the server refuses it.
- The server's customization stays `ready`, so a client that reads the session sees nothing wrong.

## Who writes

No open PR on ahpio/ahpd and no other session's worktree changes `handshake.ts` or `servers.ts` at 6e9bf9a94.
[an-mcp-token-renews-on-a-signed-in-server.md](an-mcp-token-renews-on-a-signed-in-server.md) changes the same functions, and is built first.

## The change

- `Session` gets an optional `expired(resource, server)`, which the host calls when a token with a `target` runs out.
- agent-claude removes the `Authorization` header, puts the server back in `wanted`, and its customization reads `authRequired` with reason `expired`.
- A token that comes after it applies as a first sign-in does.
- A backend without `expired`, or one that answers false, still gets `auth/required` on the session, and the host logs that once per session.
