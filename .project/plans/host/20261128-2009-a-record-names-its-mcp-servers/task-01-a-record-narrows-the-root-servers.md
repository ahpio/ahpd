---
title: A record narrows the root servers
status: todo
depends: []
layer: "sdk, server"
refs:
  - "[code://packages/sdk/src/host/spawn.ts#L1263](../../../../packages/sdk/src/host/spawn.ts#L1263) - where the servers are taken"
---

## Objective

A record with `mcpServers` gives its sessions only the root servers it names, on create, load and resume.

## Files

- `UPDATE: packages/sdk/src/host/spawn.ts:1263` - the root servers are narrowed by the record's list.
- `UPDATE: packages/sdk/src/types/agents.ts` - the record field and its check.
- `CREATE: packages/sdk/test/record-mcp-servers.test.ts` - a list, an empty list, no list, and an unknown name.

## Steps

1. Add `mcpServers` to the agent record, a list of strings.
2. Narrow the root servers by it in `mcpFor` for the record's sessions.
3. Fail the session by name when the list names a server the root config has not.
4. Write the tests for create, load and resume.

## Validation

- `record-mcp-servers.test.ts`: each case gives the servers it names.
- The sdk suite passes.

## Resume

