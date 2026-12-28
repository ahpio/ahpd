---
title: The host serves a stdio MCP server over HTTP
created: 2026-12-26
refs:
  - git://05d2d6beb - the commit of ahpd the facts were checked at
  - "[code://packages/sdk/src/types/agent.ts#L29-L65](../../packages/sdk/src/types/agent.ts#L29-L65) - `StdioMcpServer` and `HttpMcpServer`, the two transports; there is no SSE"
  - "[code://packages/sdk/src/tools/server.ts#L1-L24](../../packages/sdk/src/tools/server.ts#L1-L24) - the host tools as streamable HTTP on the daemon's listener, one path and one bearer token per session"
  - "[code://packages/sdk/src/tools/server.ts#L155-L197](../../packages/sdk/src/tools/server.ts#L155-L197) - `ProxyUpstream`, whose upstream is a URL: the pass-through proxy takes only HTTP servers"
  - "[code://packages/agent-acp/src/session/opening.ts#L304-L328](../../packages/agent-acp/src/session/opening.ts#L304-L328) - `proxyOf`, which opens that proxy for an HTTP server and keeps the upstream's headers on the host"
  - "[code://packages/agent-acp/src/session/opening.ts#L388-L401](../../packages/agent-acp/src/session/opening.ts#L388-L401) - a stdio server sent to an ACP agent as a command, its variables included, and its directory left out"
  - "[code://packages/agent-claude/src/mcp.ts#L33-L38](../../packages/agent-claude/src/mcp.ts#L33-L38) - Claude leaves out a stdio server that starts in a folder other than the session's"
  - "[code://packages/agent-pi/src/mcp.ts#L102-L122](../../packages/agent-pi/src/mcp.ts#L102-L122) - pi's servers run in the daemon through `@cofold/mcp-client`"
  - "[code://packages/sdk/src/host/spawn.ts#L1495-L1515](../../packages/sdk/src/host/spawn.ts#L1495-L1515) - the session's servers, narrowed by the record, with their secrets resolved"
  - "[code://packages/server/src/commands/options.ts#L666-L673](../../packages/server/src/commands/options.ts#L666-L673) - the root config key `mcpServers`"
  - file:///github/externals/openbot/src/backend/mcp-stdio-relay.ts - OpenBot's relay of a stdio server to streamable HTTP on 127.0.0.1 with a bearer token, read at `53af712`
  - file:///github/externals/orca/src/main/mcp-servers/session-mcp-tools.ts - Orca's relay URLs with a token in an environment variable for servers with saved credentials, read at `137019ab`
---

# The host serves a stdio MCP server over HTTP

OpenBot runs a person's stdio MCP server itself, and gives the agent a loopback HTTP address with a bearer token.
Softov asked whether ahpd has the same.
It does not, so this brief proposes it.
The goal is that a stdio server reaches every agent through the host, as an HTTP one does.
Its secrets and its folder stay on the host.

## What others do

- **OpenBot** starts each stdio server in its own process and serves it as streamable HTTP on 127.0.0.1 with a bearer token (`src/backend/mcp-stdio-relay.ts`). A flavor turns it on per agent: `relayStdioMcpServers` for Copilot, OpenCode's servers per folder, Grok's only outside a sandbox. Claude gets the relay for stdio servers too.
- **Orca** gives an agent a relay URL for a server with saved credentials, and puts the token in an environment variable. No secret reaches an argument list or a config file.
- **T3 Code** offers its own tools to an ACP agent as a stdio server that runs T3 itself, as MCP over ACP, or as HTTP. It does not relay a person's servers.

## What ahpd has today

- A server is `stdio` or `http` in the root config key `mcpServers`, with secrets as `{"$secret": name}`. A record narrows the list by name.
- The host tools are an HTTP MCP server on the daemon's own listener, one path and one bearer token per session.
- An HTTP server reaches an ACP agent through a pass-through proxy. The agent gets the proxy's URL and token, and the upstream's headers stay on the host. The proxy's upstream must be a URL.
- A stdio server reaches an ACP agent as a command with its variables. The secrets resolved into those variables go to the agent. Its directory is left out, because ACP has no field for it.
- Claude leaves out a stdio server that starts in a folder other than the session's.
- agent-pi and agent-cofold run every server inside the daemon through `@cofold/mcp-client`, so their stdio servers already run on the host.
- No code serves a stdio server over HTTP. The names "relay" and "gateway" in the code are the model gateway pipe, the client resources relay and the model proxy.

## Who writes

- `packages/sdk/src/tools/server.ts` and `packages/agent-acp/src/session/opening.ts`: the proxy gains a stdio upstream.
- `packages/agent-claude/src/mcp.ts`: Claude's stdio servers could take the same path.
- The `container/05` plans: an agent in a machine reaches the host tools only where `toolsReachable` says so, and a relayed server takes the same route.
- The brief [mcp-client](mcp-client.md) covers the `/mcp` door for outside clients. It does not touch servers given to agents.

## The change

- The host can run a stdio server from `mcpServers` in its own process, in the folder the config names, with its secrets in its environment.
- That server is served as streamable HTTP on the daemon's listener, one path and one bearer token per session, like the host tools.
- An agent gets the server as an `http` server with that URL and token, and never its command, its variables or its secrets.
- A setting per server, or per record, chooses between the relay and the plain stdio command. A stdio server that reads the agent's own folder may need to run beside the agent.
- One running server can serve several sessions where the server is stateless, as an option.

## Open points

- Is the relay the default for every stdio server, or a setting a person turns on?
- Does a relayed server run once per session or once per host?
- How does an agent in a machine reach a relayed server on the host?
- Does a stdio server's command exist in the machine today? (unverified)
- Do agent-pi and agent-cofold keep running servers in the daemon, or share the relay?
