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
Softov, 2026-11-28: "on the 401 we need a better review before implementing it". This brief is that review, and ends with the check that comes before a plan.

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

So the CLI may already report `needs-auth` after the first refused tool call. Which event moves the server is not known.

## What ahpd has today

- agent-claude maps the CLI's `needs-auth` to `authRequired` (`customizationsOf`).
- It reads the CLI's server status at the start, again while a server is `pending`, and after a client's own action on a server (`servers.ts:244-361`). It does not read it after a tool call fails.
- So even where the CLI moves a server to `needs-auth` in a turn, ahpd shows `ready` until something else reads the status.
- agent-acp has no status from an ACP server's MCP servers, so this brief is about the Claude backend.

## Who writes

No open PR on ahpio/ahpd and no other session's worktree changes `packages/agent-claude/src/session/servers.ts` at 6e9bf9a94.
[an-mcp-token-renews-on-a-signed-in-server.md](an-mcp-token-renews-on-a-signed-in-server.md) and [an-expired-mcp-token-shows-on-its-server.md](an-expired-mcp-token-shows-on-its-server.md) change the same file.

## The change

The change depends on the check in *Open points*. Two shapes are possible:

- **The CLI moves the server.** agent-claude reads the server status again after a tool result that failed with an auth error.
  The server then reads `authRequired` with the CLI's reason. The session raises `InputNeeded` for it, as AHP says.
- **The CLI does not move the server.** agent-claude reads the auth error from the tool result, and moves the server to `authRequired` itself.
  The reason is `expired` when the server had a token, and `required` when it had none.

In both, a token the client then sends is applied as a first sign-in, and the `InputNeeded` for that server goes away.

## Open points

- **The check before a plan**, as Softov chose a review first.
  Run a real CLI on Haiku against a local MCP server that answers `initialize` with 200.
  The server answers `tools/call` with 401 and a `WWW-Authenticate` header.
  Ask the model to call the tool once, then read `mcpServerStatus()`.
  Pass: the server reads `needs-auth`, which picks the first shape. Fail: it reads `connected`, which picks the second.
