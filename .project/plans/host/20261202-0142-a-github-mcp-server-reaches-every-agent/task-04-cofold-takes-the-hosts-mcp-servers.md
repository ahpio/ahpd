---
title: cofold takes the host's MCP servers
status: todo
depends: []
layer: "agent-cofold"
refs:
  - npm://@cofold/mcp-client@0.3.0 - the client release with the header function and `McpRefusal`, which agent-pi already uses
  - "[code://packages/agent-cofold/src/turnagent.ts#L392-L400](../../../../packages/agent-cofold/src/turnagent.ts#L392-L400) - the capabilities a turn runs with"
  - "[code://packages/agent-cofold/src/session.ts#L508-L513](../../../../packages/agent-cofold/src/session.ts#L508-L513) - the MCP controls that refuse today"
  - "[code://packages/sdk/src/types/agent.ts#L500-L516](../../../../packages/sdk/src/types/agent.ts#L500-L516) - `Start.mcpServers`"
  - "[code://packages/agent-pi/src/mcp.ts](../../../../packages/agent-pi/src/mcp.ts) - agent-pi's servers, the shape this task copies"
---

## Objective

A cofold session offers its model the tools of each server in `Start.mcpServers`, through `@cofold/mcp-client`.
Each server shows as a customization with its state, takes a sign-in, and starts and stops on request.

## Files

- `UPDATE: packages/agent-cofold/package.json` - `@cofold/mcp-client` at `^0.3.0`, as agent-pi names it.
- `UPDATE: packages/agent-cofold/src/turnagent.ts:392-400` - the servers' capability beside cofold's own.
- `UPDATE: packages/agent-cofold/src/session.ts:508-513` - the server rows, `authenticated`, `expired`, `startMcpServer` and `stopMcpServer`.
- `UPDATE: packages/sdk/src/types/agent.ts:500-516` - the doc stops saying cofold ignores the servers.
- `CREATE: packages/agent-cofold/test/agent-cofold-mcp.test.ts` - the cases in *Validation*.

## Steps

1. Check that `@cofold/mcp-client@0.3.0` exports the header function and `McpRefusal`.
2. Stop and ask Softov when it does not.
3. Build the session's servers with `createMcpClients`, and give `stdio` servers the allowlisted base.
4. Read the server's targeted token in the header function.
5. Add its capability to the turn's capabilities.
6. Draw each server as an MCP server customization with its state, with the sdk's `mcpServerCustomization`.
7. On a refusal, draw `authRequired` with the challenge's resource.
8. On `authenticated`, keep the token; on `expired`, drop it and draw reason `expired`.
9. Start and stop one server on request.
10. Copy the shape `pi/20261202-0142-pi-reaches-the-hosts-mcp-servers` gives agent-pi.

## Validation

- `packages/agent-cofold/test/agent-cofold-mcp.test.ts`: the model gets and calls a fake `http` server's tool.
- The same file: a 401 reads `authRequired`, and a targeted token makes the next call carry it.
- The same file: `expired` removes the token.
- The agent-cofold suite passes.

## Resume
