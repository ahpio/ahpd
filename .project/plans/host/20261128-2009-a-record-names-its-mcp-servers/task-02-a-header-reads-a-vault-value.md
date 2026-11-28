---
title: A header reads a vault value
status: todo
depends: [task-01-a-record-narrows-the-root-servers.md]
layer: "sdk, server"
refs:
  - "[code://packages/server/src/commands/options.ts#L357-L380](../../../../packages/server/src/commands/options.ts#L357-L380) - the entry schema"
---

## Objective

The host reads a root MCP server header that is a vault reference when the session opens.
Its value never reaches a file or a log.

## Files

- `UPDATE: packages/server/src/commands/options.ts:357-380` - a header value may be a `$secret` reference.
- `UPDATE: packages/sdk/src/host/spawn.ts` - references are read from the vault for the session's owner when it opens.
- `UPDATE: packages/sdk/test/record-mcp-servers.test.ts` - a header read from the vault, and one that cannot be read.
- `UPDATE: docs/sdk/TOOLS.md` - the record list and the header reference.
- `UPDATE: docs/updates/v0_16.md` - one line in the rc.2 section, under the heading of its area.

## Steps

1. Accept `{ "$secret": "<scope>:<name>" }` as a header value in the schema.
2. Read it from the vault with the reader of a record's `env`, when the session opens.
3. Fail the session when the vault has no such secret, naming the server, the header and the secret.
4. Never write the value to a file or a log line.
5. Write the tests, the docs and the release note.

## Validation

- The test: a header with a reference reaches the backend as its value; a missing secret fails by name.
- The sdk and server suites pass.

## Resume

