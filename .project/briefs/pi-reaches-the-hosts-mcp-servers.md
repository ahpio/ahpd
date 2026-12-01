---
title: pi reaches the host's MCP servers
created: 2026-12-01
refs:
  - git://da2af9b01 - the commit of ahpd the facts were checked at
  - git://073976a5a - beorn's fork adds a Streamable HTTP MCP client to the sdk, and agent-pi offers the host's servers through it
  - git://a37e97a74 - beorn's fork throws on a malformed MCP reply, and drops a turn's tokens in a `finally`
  - git://383873685 - beorn's fork puts the check for a credential header in `vault.ts`
  - "git://492047737 - beorn's fork adds `builtinTools: false` to agent-pi"
  - git://37a0595ae - beorn's fork adds `builtinTools` to the plugin manifest test
  - git://ba60537b5 - beorn's fork clears the `builtinTools` test folders through the shared helper
  - "[code://packages/agent-pi/src/session.ts#L1730-L1732](../../packages/agent-pi/src/session.ts#L1730-L1732) - \"pi's MCP servers are its extensions' business\": `startMcpServer` and `stopMcpServer` answer false"
  - "[code://packages/sdk/src/types/agent.ts#L421-L436](../../packages/sdk/src/types/agent.ts#L421-L436) - `Start.mcpServers`: the host's servers and the client plugins' servers, which pi and cofold ignore"
  - "[code://packages/sdk/src/host/spawn.ts#L1244-L1253](../../packages/sdk/src/host/spawn.ts#L1244-L1253) - the host narrows its servers to the record's `mcpServers` and reads each `$secret` header"
  - "[code://packages/sdk/src/host/spawn.ts#L1306](../../packages/sdk/src/host/spawn.ts#L1306) - the client plugins' servers are laid over the host's"
  - "[code://packages/sdk/src/types/session.ts#L956-L968](../../packages/sdk/src/types/session.ts#L956-L968) - `Session.expired`, which a backend gives to take a targeted token's expiry"
  - "[code://packages/agent-pi/src/session.ts#L175-L177](../../packages/agent-pi/src/session.ts#L175-L177) - `hostTools: false` drops each tool with no owner"
  - "[code://packages/agent-pi/src/backend.ts#L325-L345](../../packages/agent-pi/src/backend.ts#L325-L345) - pi is built with the host's tools as `customTools`, and its own tools stay on"
  - "[code://packages/agent-claude/package.json#L65](../../packages/agent-claude/package.json#L65) - agent-claude depends on `@cofold/mcp-client` ^0.2.0"
  - "[code://packages/agent-claude/src/session/mcpskills.ts#L7-L8](../../packages/agent-claude/src/session/mcpskills.ts#L7-L8) - agent-claude connects to MCP servers with `connectMcp` and `expandServer` from `@cofold/mcp-client`"
  - "[code://packages/agent-pi/src/plugin.ts#L87](../../packages/agent-pi/src/plugin.ts#L87) - the fields a pi record takes"
  - "[code://.project/plans/pi/16-agent-pi-is-on-pi-1-3/plan.md#L51](../plans/pi/16-agent-pi-is-on-pi-1-3/plan.md#L51) - the move to pi 1.3 left MCP in SDK sessions out"
  - npm://@earendil-works/pi-coding-agent@1.5.2 - `dist/extensions/index.js` L5-L12, a built-in `mcp` extension; `dist/core/mcp-servers.d.ts` L2-L7, servers from `mcp.json` and `pi.registerMcpServer()`
  - npm://@earendil-works/pi-coding-agent@1.5.2 - `dist/extensions/mcp/index.d.ts` L1-L17, a server's tools are reached through codemode unless its `exposure` is `direct`
  - "npm://@earendil-works/pi-coding-agent@1.5.2 - `dist/core/sdk.d.ts` L26-L55, `noTools: 'builtin'` and `excludeTools`"
---

# pi reaches the host's MCP servers

Softov wants a pi session to reach the MCP servers the host is configured with, as Claude and ACP sessions do.
Today pi drops them.
The goal is that a pi session offers the model the tools of each server it is handed.
It signs in to a server with the token a client sends, and it can run without pi's own tools.
Softov answered on 2026-11-30 that a host GitHub MCP server is offered to every agent, not only Claude.
A separate brief, `a-github-mcp-server-reaches-every-agent`, covers that server; this brief gives pi the way to reach any of the host's servers.

## What others do

- beorn's fork adds a Streamable HTTP MCP client to the sdk, written by hand with no dependency (`git://073976a5a`).
  It speaks `initialize`, `tools/list` and `tools/call` with `Mcp-Session-Id`, and no `GET` stream.
- In beorn's agent-pi, each offered `http` server's tools become pi tools, and each server shows as a customization with its state.
  A `stdio` server shows as an error, because the client speaks HTTP only.
- A header's `$secret` is read from the vault, and a client's token for a server is sent on that server's requests.
  A turn's tokens are dropped in a `finally` when the turn ends (`git://a37e97a74`).
  A malformed MCP reply throws (`git://a37e97a74`).
- beorn's `builtinTools: false` builds pi with `noTools: 'builtin'` and `excludeTools`, and leaves out the shell tool that carries the record's variables (`git://492047737`).
  A start that still finds a built-in tool active is refused, and the active tools are logged.
- pi 1.5.2 has its own MCP extension, built in.
  It connects the servers of `mcp.json` and the servers an extension registers with `pi.registerMcpServer()`.
  Its config takes `stdio` and `http` servers, with headers.
  By default a server's tools are callable only from codemode scripts; `exposure: 'direct'` declares them to the model.
- pi 1.5.2's SDK takes `noTools: 'builtin'`, which turns off pi's built-in tools and keeps the custom ones.

## What ahpd has today

- The host narrows its servers to the record's `mcpServers` and reads each `$secret` header before a backend sees them ([`code://packages/sdk/src/host/spawn.ts`](../../packages/sdk/src/host/spawn.ts#L1244-L1253)).
  The client plugins' servers are laid over the host's ([`code://packages/sdk/src/host/spawn.ts`](../../packages/sdk/src/host/spawn.ts#L1306)).
- The result is `Start.mcpServers`, and its doc says pi and cofold ignore it ([`code://packages/sdk/src/types/agent.ts`](../../packages/sdk/src/types/agent.ts#L421-L436)).
- agent-pi's session answers false to `startMcpServer` and `stopMcpServer`, and gives no `authenticated` and no `expired` ([`code://packages/agent-pi/src/session.ts`](../../packages/agent-pi/src/session.ts#L1730-L1732)).
- The sdk has no MCP client, and no ahpd package names `@modelcontextprotocol/sdk` as a dependency.
- agent-claude depends on `@cofold/mcp-client` ([`code://packages/agent-claude/package.json`](../../packages/agent-claude/package.json#L65)).
  It connects to MCP servers with that package's `connectMcp` and `expandServer` ([`code://packages/agent-claude/src/session/mcpskills.ts`](../../packages/agent-claude/src/session/mcpskills.ts#L7-L8)).
- pi gets the host's tools as `customTools`, and its own tools stay on ([`code://packages/agent-pi/src/backend.ts`](../../packages/agent-pi/src/backend.ts#L325-L345)).
  A record's `hostTools: false` drops the host's tools ([`code://packages/agent-pi/src/session.ts`](../../packages/agent-pi/src/session.ts#L175-L177)).
  No field turns off pi's own tools ([`code://packages/agent-pi/src/plugin.ts`](../../packages/agent-pi/src/plugin.ts#L87)).
- The move to pi 1.3 left MCP in SDK sessions out of its scope ([`code://.project/plans/pi/16-agent-pi-is-on-pi-1-3/plan.md`](../plans/pi/16-agent-pi-is-on-pi-1-3/plan.md#L51)).
- ahpd is on pi 1.5.2, which ships the built-in MCP extension.

## Who writes

- beorn's fork carries the six commits.
  His versions also read fork-only fields: `highteaTools`, `managedTurnOf` and `requiresClientToken`.
  ahpd declined `requiresClientToken`, and the other two serve his deployment.
- The planned `acp/20261129-0949-an-acp-agent-reaches-mcp-through-the-host` changes agent-acp, not agent-pi.
- [the-rest-of-an-mcp-tokens-lifetime.md](the-rest-of-an-mcp-tokens-lifetime.md) makes a targeted revoke call `expired`; the pi session here gives `expired`, so a revoke reaches pi too.
- No open PR and no other worktree changes `packages/agent-pi/src`.
- The cofold repository owns `@cofold/mcp-client`.
  The change to that client is made and released there before agent-pi uses it.

## The change

- A pi session reaches every server in `Start.mcpServers`, and the model is offered the tools of each.
- pi reaches the servers through `@cofold/mcp-client`, the client that agent-claude already uses (Softov, 2026-12-01).
- The cofold repository extends `@cofold/mcp-client` first, and releases it before agent-pi uses it (Softov, 2026-12-01).
  A callback gives the headers for each request, so a token for one turn applies.
  A 401 reply is handled, so an MCP sign-in works.
- cofold's own agent uses the same client later (Softov, 2026-12-01).
- beorn's sdk client is the reference for behaviour, not code to port (Softov, 2026-12-01).
- Each server shows on the session as an MCP server customization, with its state: starting, ready, needing a sign-in, or failed.
- A server that refuses with 401 or 403 is drawn as `authRequired`, and a client's targeted token reaches it through `authenticated`.
- `expired` takes a server's token away and draws it as `authRequired`, reason `expired`.
- A malformed reply from a server fails the call with a message that names the server.
- `startMcpServer` and `stopMcpServer` act on these servers.
- A pi record takes `builtinTools`, on by default, as beorn's fork does.
  Off builds pi with `noTools: 'builtin'`, and leaves out the shell tool that carries the record's variables.
- `Start.mcpServers`'s doc stops saying that pi ignores the servers.

## Questions for the plan

- The plan must ask Softov whether pi offers `stdio` servers, or only `http` servers.
- The plan must ask Softov whether a server's tools go to the model directly, or through pi's codemode.
