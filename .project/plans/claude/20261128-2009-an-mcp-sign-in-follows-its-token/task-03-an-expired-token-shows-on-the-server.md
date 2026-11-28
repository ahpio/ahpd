---
title: An expired token shows on the server
status: todo
depends: [task-02-a-renewal-reaches-a-signed-in-server.md]
layer: "sdk, agent-claude"
refs:
  - "[code://packages/sdk/src/host/handshake.ts#L207-L226](../../../../packages/sdk/src/host/handshake.ts#L207-L226) - `expireToken`"
  - "[code://packages/sdk/src/types/session.ts](../../../../packages/sdk/src/types/session.ts) - the `Session` interface"
---

## Objective

An expired targeted token leaves the CLI, and the server reads `authRequired` with reason `expired`.

## Files

- `UPDATE: packages/sdk/src/types/session.ts` - an optional `expired(resource, server): Promise<boolean>`.
- `UPDATE: packages/sdk/src/host/handshake.ts:207-226` - `expireToken` asks the chats first, and falls back to `auth/required`.
- `UPDATE: packages/agent-claude/src/session/servers.ts` - `expired` removes the header and puts the server back in `wanted`.
- `UPDATE: packages/agent-claude/src/session/customizations.ts` - an expired server reads `authRequired` with reason `expired`.
- `UPDATE: packages/sdk/test/authenticate-target.test.ts` - the expiry cases.
- `UPDATE: packages/agent-claude/test/agent-claude-mcp-sign-in.test.ts` - the expiry case.

## Steps

1. Add the optional `expired` to `Session`.
2. Call it from `expireToken` for a token with a target, on each chat of the session.
3. Send `auth/required` only when no chat answered true, and log that once per session.
4. Remove the `Authorization` header in agent-claude and call `setMcpServers`.
5. Mark the server as lapsed, so its customization reads reason `expired` until a token arrives.
6. Write the tests.

## Validation

- `authenticate-target.test.ts`: a backend that takes the expiry gets no `auth/required`; one without it does.
- `agent-claude-mcp-sign-in.test.ts`: the server reads `authRequired` with reason `expired`.

## Resume

