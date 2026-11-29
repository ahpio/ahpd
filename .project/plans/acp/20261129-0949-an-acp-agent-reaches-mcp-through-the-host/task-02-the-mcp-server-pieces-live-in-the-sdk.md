---
title: The MCP server pieces live in the sdk
status: todo
depends: []
layer: "sdk, agent-claude"
refs:
  - git://46fa719e9 - beorn's fork: `protectedResource` moves to the sdk
  - git://0dd84de8d - beorn's fork: one builder for an MCP server's customization
  - "[code://packages/agent-claude/src/mcp.ts#L129](../../../../packages/agent-claude/src/mcp.ts#L129) - `protectedResource`"
  - "[code://packages/agent-claude/src/session/customizations.ts#L513](../../../../packages/agent-claude/src/session/customizations.ts#L513) - agent-claude's `mcpServer` customization"
---

## Objective

`protectedResource` and one builder for an `mcpServer` customization live in `@ahpd/sdk`, and agent-claude uses them with no change in what it publishes.

## Files

- `CREATE: packages/sdk/src/tools/mcpserver.ts` - `protectedResource` and `mcpServerCustomization`.
- `UPDATE: packages/sdk/src/index.ts` - both exported.
- `UPDATE: packages/agent-claude/src/mcp.ts:129` - `protectedResource` comes from the sdk.
- `UPDATE: packages/agent-claude/src/session/customizations.ts:513` - the customization comes from the shared builder.
- `CREATE: packages/sdk/test/mcp-server-customization.test.ts` - the builder's shapes.

## Steps

1. Read `git show 46fa719e9 0dd84de8d` in `/github/ahpd`.
2. Move `protectedResource` to the sdk, with its own metadata URL read as beorn's reads it.
3. Write `mcpServerCustomization`, from agent-claude's current shape.
4. Change agent-claude to use both.
5. Write the builder's test.

## Validation

- `mcp-server-customization.test.ts`: the builder gives agent-claude's shapes for `starting`, `ready`, `authRequired` and `error`.
- The agent-claude suite passes unchanged, which shows the published shape did not move.
- The sdk and agent-claude suites pass through the test queue.

## Resume
