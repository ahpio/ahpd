---
title: A refused call reads the status
status: todo
depends: [task-03-an-expired-token-shows-on-the-server.md]
layer: "agent-claude"
refs:
  - "[code://packages/agent-claude/src/session/servers.ts#L244-L361](../../../../packages/agent-claude/src/session/servers.ts#L244-L361) - `refreshMcp`"
---

## Objective

After an MCP tool call fails, agent-claude reads the server status again.
A server the CLI moved to `needs-auth` then reads `authRequired`, and the session needs input.

## Files

- `UPDATE: packages/agent-claude/src/session/servers.ts` - a read of the status after a failed MCP tool result.
- `UPDATE: packages/agent-claude/src/session/stream.ts` - a failed tool result of an `mcp__` tool asks for the read.
- `UPDATE: packages/agent-claude/test/agent-claude-mcp-sign-in.test.ts` - a refused call moves the server to `authRequired`.
- `UPDATE: docs/sdk/AUTHENTICATION.md` - what renewal, expiry and a refused call do to an MCP server.
- `UPDATE: docs/updates/v0_16.md` - one line in the rc.2 section, under the heading of its area.

## Steps

1. Call `refreshMcp` once after a tool result with `is_error` for an `mcp__<server>__` tool.
2. Raise `InputNeeded` for a server that moves to `authRequired` in a turn, as AHP says.
3. Clear it when `authenticated` applies a token for the server.
4. Write the test with a scripted SDK that reports `needs-auth` after the failed call.
5. Update the docs and add the release note.

## Validation

- `agent-claude-mcp-sign-in.test.ts`: the server reads `authRequired`, and the session needs input.
- The agent-claude and sdk suites pass.

## Resume

Not built: the plan is wrong about the code, see the plan Resume state.
