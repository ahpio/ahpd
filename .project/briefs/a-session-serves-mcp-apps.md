---
title: A session serves MCP Apps
created: 2026-12-28
refs:
  - git://05cafb80e - the commit of this repository the facts were checked at
  - "[code://packages/sdk/src/host/connectorswitches.ts#L227-L250](../../packages/sdk/src/host/connectorswitches.ts#L227-L250) - `customizationOf`: a connector's `mcpServer` entry, with `uri` set to `connectors://<adapter>/<id>` and no `channel`"
  - "[code://packages/sdk/src/resources/resources.ts#L93](../../packages/sdk/src/resources/resources.ts#L93) - the refusal a read of `connectors://` gets today"
  - "[code://packages/sdk/src/connectors/actions.ts#L138](../../packages/sdk/src/connectors/actions.ts#L138) - `toolsOf`, a connector's action tools"
  - "[code://packages/sdk/src/host/handshake.ts#L461](../../packages/sdk/src/host/handshake.ts#L461) - the client's `capabilities`, read for its row and kept nowhere else"
  - "[code://packages/sdk/src/access/users.ts#L39](../../packages/sdk/src/access/users.ts#L39) - the `member` role holds `mcp:call`"
  - "[code://.project/plans/host/20261124-0923-the-small-wire-items-of-ahp-1-1-0/deferred.md](../plans/host/20261124-0923-the-small-wire-items-of-ahp-1-1-0/deferred.md) - `resultMetadata` is lost on a restart, so a restored App card has no View"
  - "[code://.project/briefs/a-client-row-says-more-of-its-connection.md](a-client-row-says-more-of-its-connection.md) - the client's `mcpApps` capability is not kept"
  - git://47e5e833 - the commit of agent-host-protocol checked
  - https://github.com/microsoft/agent-host-protocol/blob/47e5e833/docs/specification/mcp-channel.md - the `mcp://` channel and its capability sets
  - https://github.com/microsoft/agent-host-protocol/blob/47e5e833/docs/guide/mcp.md - the MCP Apps section of the MCP guide
  - https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/draft/apps.mdx - MCP Apps, SEP-1865
  - git://f5b2b95f - the commit of VS Code checked
  - https://github.com/microsoft/vscode/blob/f5b2b95f/src/vs/workbench/contrib/chat/browser/agentSessions/agentHost/agentHostCustomizationService.ts#L396-L403 - VS Code reads a server's `uri` for its path, and lists its tools only over `channel`
  - https://github.com/microsoft/vscode/blob/f5b2b95f/src/vs/platform/agentHost/common/agentHostCustomizationUri.ts#L40-L43 - the schemes VS Code does not read
  - https://github.com/microsoft/vscode/blob/f5b2b95f/src/vs/workbench/contrib/mcp/browser/mcpToolCallUI.ts#L254-L257 - an App's View calls `tools/call` over the channel
  - https://github.com/microsoft/vscode/blob/f5b2b95f/src/vs/workbench/contrib/chat/browser/aiCustomization/toolsListWidget.ts#L482 - a tool under a connected server is drawn with no switch
---

# A session serves MCP Apps

Softov wants an MCP server in a session to work in a client as fully as VS Code's own servers do.
That means its tools listed, its source readable, and its Apps drawn.
He found the gap on 2026-12-28 in VS Code, with connectors switched on as MCP servers.
Each connector shows a path such as `/wpb`, the read of it fails, and its tools say *No tools*.
He said MCP Apps are needed too.

## What others do

**AHP** defines an `mcp://` side channel, at [`mcp-channel.md`](https://github.com/microsoft/agent-host-protocol/blob/47e5e833/docs/specification/mcp-channel.md).

- A host puts `channel` and `mcpApp.capabilities` on an `mcpServer` entry.
  It does so only for a client that sent `capabilities.mcpApps` at `initialize`.
- The channel speaks MCP as is, with no `initialize`, routed by its `channel` URI.
- A method is served only when a capability names it; any other gets `-32601`.
  - `serverTools` serves `tools/list` and `tools/call`.
  - `serverResources` serves `resources/list`, `resources/templates/list` and `resources/read`.
  - `logging` and `sampling` are the other two sets.
- A channel is present only when its entry names at least one capability set.
  It may be present only while the server is `ready`.
- A tool call with a View carries `contributor: { kind: 'mcp', customizationId }` and `_meta.ui.resourceUri`.
  The client reads that resource over the channel and draws it in a sandboxed frame.
- The harness holds the MCP connection, and the host forwards the channel into it.

**VS Code**, at the commit checked:

- It draws an entry's `uri` path under its name, and reads it unless its scheme is `agent-builtin`, `agent-discovery` or `claude-internal`.
- Its Tools list asks `tools/list` over `channel`, and shows *No tools* where there is none.
- It calls `tools/call` over the channel only from an App's View.
- A tool under a host's server is drawn with no switch of its own.

## What ahpd has today

- A connector's entry has `uri: connectors://<adapter>/<id>`, no `channel` and no `mcpApp`.
- A read of `connectors://` is refused: nothing serves that scheme.
- ahpd serves no `mcp://` channel for any server, so every server shows *No tools* in VS Code.
- The client's `capabilities.mcpApps` is read for its row and not kept for the connection.
- A tool call's `resultMetadata` and `_meta` pass through while the host runs, and are lost on a restart.
- The `member` role holds `mcp:call`.

## Who writes

- `packages/sdk/src/host/connectorswitches.ts` and the connector actions were last changed by #829 and #839, both merged.
- No other open branch touches the connector switches or the resource routes, checked on 2026-12-28.
- The backends own their MCP clients: `agent-claude` through the Claude Agent SDK, `agent-acp` and `agent-pi` through their own.

## The change

**Part 1, connectors.** ahpd serves these itself.

- A read of `connectors://<adapter>/<id>` answers a short page: adapter, account, state and actions.
  Only a person who can read that connector gets it, the same people who see the switch.
- A connector's entry carries a `channel` and `mcpApp.capabilities.serverTools`, for a client that declared `mcpApps`.
- `tools/list` on the channel lists the connector's action tools.
- `tools/call` on the channel runs one, under Softov's rules of 2026-12-28:
  - The caller may read the connector and the session, and holds `mcp:call`.
  - It asks as the agent's call asks: the session's confirmation and the approvals list.
  - It acts as the caller, and the audit names the caller and the session.
  - The agent is told of it only where a root option turns that on; it is off by default.
- A tool of a connector turned off in a session is no longer offered there.

**Part 2, the backends' servers.** A plan for each backend.

- `serverTools` and `serverResources` are forwarded into the backend's MCP client.
- A tool call with a View carries `contributor` and `_meta.ui`.
- `resultMetadata` is kept across a restart, which the deferred item asks for.

## Open points

- VS Code draws no switch for one tool of a host's server.
  AHP has no message for one tool's switch either.
  Softov asked that one tool's switch be honoured; it needs a client that sends it, or a protocol change.
- Every `member` holds `mcp:call`, so every member who reads a connector may call its tools from a client.
- Whether `logging` and `sampling` are served in part 2.
