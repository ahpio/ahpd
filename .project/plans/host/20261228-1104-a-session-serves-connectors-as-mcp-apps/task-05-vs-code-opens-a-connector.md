---
title: VS Code opens a connector and lists its tools
status: done
depends:
  - task-03-a-call-acts-as-the-caller.md
layer: sdk
refs:
  - "[code://packages/sdk/src/host/mcpchannel.ts#L170-L220](../../../../packages/sdk/src/host/mcpchannel.ts#L170-L220) - `knownSession`, the page's text and its `resolve`"
  - "[code://packages/sdk/src/host/spawn.ts#L763-L770](../../../../packages/sdk/src/host/spawn.ts#L763-L770) - `hostToolCallAsks` reads a session that is not running from its record"
  - "[code://packages/sdk/src/host/chatactions.ts#L403-L418](../../../../packages/sdk/src/host/chatactions.ts#L403-L418) - `keepGrant` keeps a session grant in the record of a session that is not running"
  - "[code://packages/sdk/src/host/admission.ts#L278-L288](../../../../packages/sdk/src/host/admission.ts#L278-L288) - a provider's `authorize` excuses a resolve as it excuses a read"
  - https://github.com/microsoft/vscode/blob/f5b2b95f/src/vs/platform/agentHost/browser/agentHostProtocolClient.ts - the `initialize` VS Code sends, with no `mcpApps`
  - https://github.com/microsoft/vscode/blob/f5b2b95f/src/vs/platform/agentHost/common/agentHostFileSystemProvider.ts - `stat` asks `resourceResolve` before `readFile` asks `resourceRead`
---

## Objective

VS Code lists a connector's tools, in a session that runs and in one that does not, and opens the connector's page.
Three faults found live against VS Code at `f5b2b95f` are fixed.

## Files

- `UPDATE: packages/sdk/src/host/mcpchannel.ts` - no `mcpApps` check and no strip, any known session, and `resolve` on the page.
- `UPDATE: packages/sdk/src/host.ts` - `withoutAppsFor` and `declaresMcpApps` removed.
- `UPDATE: packages/sdk/src/host/routing.ts` - `projectSnapshot` keeps a connector's `channel` and `mcpApp`.
- `UPDATE: packages/sdk/src/host/context.ts` - `declaresMcpApps` removed.
- `UPDATE: packages/sdk/src/host/spawn.ts:763-770` - `hostToolCallAsks` reads the record's config where no session runs.
- `UPDATE: packages/sdk/src/host/chatactions.ts:403-418` - `keepGrant` keeps a session grant in the record where no session runs.
- `UPDATE: packages/sdk/src/host/admission.ts:278-288` - `resourceResolve` in `EXCUSED`.
- `UPDATE: packages/sdk/src/types/resources.ts` - `resolve` takes the reader.
- `UPDATE: packages/sdk/src/host/resourcemethods.ts:673` - `resourceResolve` hands the reader to the provider.
- `UPDATE: packages/sdk/test/host-connector-mcp-channel.test.ts` - a client with no `mcpApps`, a session that is not running, and the resolve.
- `UPDATE: docs/plugins/PLUGINS.md` - every client, a session that is not running, and the resolve.

## Steps

1. Remove the `mcpApps` check from `handle`, and the strip from both projections.
2. Remove `declaresMcpApps`, `withoutAppsFor` and `customizationsWithoutApps`, and keep the capabilities on the client row.
3. Open the channel of any session the host knows, as `actions.ts` knows a session.
4. Read the config of a session that is not running from its record in `hostToolCallAsks`.
5. Make `keepGrant` write a session grant to the record when no session runs.
6. Answer `resolve` on a connector's page with a `file` the size of the page, refused as the read is.
7. Add `resourceResolve` to the operations a provider's `authorize` excuses.

## Validation

- `packages/sdk/test/host-connector-mcp-channel.test.ts`, *a connector's channel in a session*, checks a client with no `mcpApps`.
- The same file, *a session that is not running*, checks a list, a call, a grant and the refusals.
- The same file, *a read of a connector*, checks the resolve and its refusals.

## Resume

Done on 2026-12-29.
