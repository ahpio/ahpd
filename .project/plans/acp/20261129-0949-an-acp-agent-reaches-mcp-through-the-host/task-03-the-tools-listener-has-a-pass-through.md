---
title: The tools listener has a pass-through
status: todo
depends: [task-02-the-mcp-server-pieces-live-in-the-sdk.md]
layer: "sdk"
refs:
  - git://abfb33748 - beorn's fork: `ToolsServers.openProxy` and `tools-proxy.test.ts`
  - "[code://packages/sdk/src/tools/server.ts#L135](../../../../packages/sdk/src/tools/server.ts#L135) - `ToolsServers`"
  - "[code://packages/sdk/src/tools/server.ts#L394](../../../../packages/sdk/src/tools/server.ts#L394) - `toolServers`"
---

## Objective

`ToolsServers.openProxy` opens `/ahp-mcp/<uuid>` with a token of its own, and forwards each request to one upstream MCP server with the token it holds now.

## Files

- `UPDATE: packages/sdk/src/tools/server.ts:135` - `openProxy` on `ToolsServers`, and the proxy handle with `setToken` and `close`.
- `UPDATE: packages/sdk/src/tools/server.ts:394` - the proxy's routing, header list and answers.
- `UPDATE: packages/sdk/src/types/agent.ts` - `Start.proxyServer`, which hands a backend the pass-through.
- `UPDATE: packages/sdk/src/host/spawn.ts` - `proxyServer` in the start a backend gets, closed with the session.
- `CREATE: packages/sdk/test/tools-proxy.test.ts` - beorn's cases.

## Steps

1. Read `git show abfb33748` in `/github/ahpd`, and copy its shape.
2. Open `/ahp-mcp/<uuid>` with a token of its own, and refuse a request without it.
3. Forward only `accept`, `content-type`, `mcp-session-id`, `mcp-protocol-version` and `last-event-id`, with the current token or else the configured one.
4. Answer only `content-type`, `mcp-session-id`, `mcp-protocol-version` and `cache-control`, and never `WWW-Authenticate`.
5. Refuse a redirect, and tell the caller of a 401 or a 403 with its scope.
6. Abort what is in flight on `close`, and answer 404 after it.
7. Hand `Start.proxyServer` to a backend, and close each proxy with its session.
8. Copy beorn's test cases.

## Validation

- `tools-proxy.test.ts`: the proxy refuses a request without its token.
- `tools-proxy.test.ts`: a token set mid-session reaches the next upstream request.
- `tools-proxy.test.ts`: the proxy tells the caller of a 401 upstream, and refuses a redirect.
- `tools-proxy.test.ts`: after `close`, a request answers 404.
- The sdk suite passes through the test queue.

## Resume
