---
title: An MCP token renews on a signed-in server
created: 2026-11-28
refs:
  - git://6e9bf9a94 - main when the facts were checked
  - "[code://packages/sdk/src/host/handshake.ts#L914-L917](../../packages/sdk/src/host/handshake.ts#L914-L917) - the chats a token reaches: only those whose `awaiting()` lists its resource"
  - "[code://packages/sdk/src/host/handshake.ts#L1060](../../packages/sdk/src/host/handshake.ts#L1060) - the token handed to each of those chats"
  - "[code://packages/agent-claude/src/session/servers.ts#L792-L818](../../packages/agent-claude/src/session/servers.ts#L792-L818) - `authenticated` and `awaiting`, which know only the servers still waiting"
---

# An MCP token renews on a signed-in server

A client that renews an MCP server's token before the old one runs out has the new token used at once.
Today ahpd drops the renewal, and the server keeps the old token until it fails.
The goal: a renewed token reaches the server it names, whether the server waits for a sign-in or is signed in already.

## What others do

VS Code's MCP client adds the newest token to every request it sends (`_addAuthHeader` in `src/vs/workbench/api/common/extHostMcp.ts`), so a renewal applies to the next request.

## What ahpd has today

- `authenticate` with a `target` hands the token to the chats of that session whose `awaiting()` lists the resource (`handshake.ts:914-917`).
- agent-claude's `awaiting()` lists only the servers in `wanted` (`servers.ts:818`). A server leaves `wanted` once it is signed in (`servers.ts:810`).
- So a renewal for a signed-in server reaches no chat, and `authenticated` is never called for it.

## Who writes

No open PR on ahpio/ahpd and no other session's worktree changes `handshake.ts` or `servers.ts` at 6e9bf9a94.
[a-failed-mcp-reconnect-keeps-the-server-waiting.md](a-failed-mcp-reconnect-keeps-the-server-waiting.md) and [an-expired-mcp-token-shows-on-its-server.md](an-expired-mcp-token-shows-on-its-server.md) change the same functions.

## The change

- A token with a `target` reaches every chat of the target's session. The host already checked that the target is an MCP server of that session.
- agent-claude keeps each server a client signed in, beside `wanted`, so `authenticated` takes a renewal for the same resource.
- A token with no `target` still reaches only the chats whose `awaiting()` lists its resource.
