---
title: An MCP 401 after connect asks for sign-in
created: 2026-11-28
refs:
  - git://6e9bf9a94 - main when the facts were checked
  - "[code://packages/agent-claude/src/session/servers.ts#L244-L361](../../packages/agent-claude/src/session/servers.ts#L244-L361) - `refreshMcp` and when it runs: at start, while a server is pending, and after a client's own action"
  - npm://@modelcontextprotocol/sdk@1.30.0 - `dist/esm/client/streamableHttp.js` L315-L360, where a 401 or 403 on any request runs the sign-in and sends again
  - npm://@anthropic-ai/claude-agent-sdk@0.3.325 - the bundled CLI, read by its strings only
  - npm://@microsoft/agent-host-protocol@1.1.0 - `SessionMcpServerStateChangedAction`, whose move to `authRequired` mid-turn SHOULD also raise `InputNeeded`
  - https://github.com/microsoft/vscode/blob/1564f100807a/src/vs/workbench/api/common/extHostMcp.ts#L845-L890 - VS Code's MCP client, `_fetchWithAuthRetry`, on every request
  - https://github.com/microsoft/vscode/blob/1564f100807a/src/vs/platform/agentHost/node/codex/codexMcpServers.ts#L376-L392 - VS Code's agent host, which finds a Codex server's sign-in only in a failed start
---

# An MCP 401 after connect asks for sign-in

An MCP server that refuses a request with 401 after it connected makes ahpd ask the person to sign in.
Today ahpd learns that a server needs a sign-in only when the CLI says so at connect. A server that lets the connection through with no token and refuses every tool call reads `ready`, and every call fails with no sign-in offered.
The goal: a 401 on any request of a server puts it in `authRequired`, and the session asks for input.
The server's entry needs no flag for it.
Softov, 2026-11-28: "on the 401 we need a better review before implementing it". This brief is that review, with the check by hand that it asked for.

## What others do

- **The MCP TypeScript SDK 1.30.0**, an ahpd dependency: `send()` treats a 401 on any request as a challenge. With an auth provider it runs the sign-in and sends the request again (`streamableHttp.js` L315-L330). A 403 with a scope challenge does the same (L337-L360).
- **VS Code's MCP client**: every request goes through `_fetchWithAuthRetry`. A 401 or 403 runs discovery and the sign-in, and the request is sent again with the new token. A second refusal with a token asks for a new registration.
- **AHP 1.1.0**: `session/mcpServerStateChanged` names this case. "When the transition is to `authRequired` because of a request issued mid-turn, the host SHOULD also raise `InputNeeded` on the session". `McpAuthRequiredReason` has `required`, `expired` and the step-up case for scopes.
- **VS Code's agent host**: for Codex it moves a server to `authRequired` only when its start failed.
  It matches words such as "not logged in" or "401" (`codexStartupErrorNeedsAuth`). No path for a 401 in a turn was found.

## What the Claude CLI does

Read from the strings of the CLI that `@anthropic-ai/claude-agent-sdk@0.3.325` bundles, not from a run:

- A tool call that gets 401 throws `McpAuthError` with "Tool call returned 401 Unauthorized - token may have expired". Its `authErrorKind` is `token_expired` or `insufficient_scope`.
- A step of the CLI's state moves a `connected` server to `needs-auth`.
- A server whose tool listing got 401 at connect is marked `needs-auth` (`discoveryAuthFailure`).

Checked with a run on 2026-11-28: the same CLI on Haiku, against a local MCP server.
The server answered `initialize` and `tools/list` with no token, and `tools/call` with 401 and a `WWW-Authenticate` header.

| The server's authorization server | What the CLI did after the refused `tools/call` | `mcpServerStatus()` after it |
| --- | --- | --- |
| Its metadata answers | Read the protected resource and the authorization server metadata. Told the model "needs you to sign in again". | `needs-auth`, right after the tool result, and still 3 s after the turn |
| Its metadata answers 404 | Read the metadata, then reconnected the server and called the tool once more. Told the model "session expired". | `pending`, then `connected` |

So the CLI moves a server to `needs-auth` itself when the server can be signed in to. A server with no authorization server stays `connected`, and there is nothing a client could sign in with.

## What ahpd has today

- agent-claude maps the CLI's `needs-auth` to `authRequired` (`customizationsOf`).
- It reads the CLI's server status at the start, again while a server is `pending`, and after a client's own action on a server (`servers.ts:244-361`). It does not read it after a tool call fails.
- So even where the CLI moves a server to `needs-auth` in a turn, ahpd shows `ready` until something else reads the status.
- agent-acp has no status from an ACP server's MCP servers, so this brief is about the Claude backend.

## Who writes

No open PR on ahpio/ahpd and no other session's worktree changes `packages/agent-claude/src/session/servers.ts` at 6e9bf9a94.
[an-mcp-token-renews-on-a-signed-in-server.md](an-mcp-token-renews-on-a-signed-in-server.md) and [an-expired-mcp-token-shows-on-its-server.md](an-expired-mcp-token-shows-on-its-server.md) change the same file.

## The change

- agent-claude reads the server status again after a tool result of an MCP tool that failed. (The check of 2026-11-28 picked this shape: the CLI moves the server itself.)
- The server then reads `authRequired` with the CLI's reason, as at connect, and the session raises `InputNeeded` for it, as AHP says.
- A token the client then sends is applied as a first sign-in, and the `InputNeeded` for that server goes away.
- A server with no authorization server is left as the CLI reports it. (defaulted: there is nothing to sign in with, and the CLI reconnects it.)
