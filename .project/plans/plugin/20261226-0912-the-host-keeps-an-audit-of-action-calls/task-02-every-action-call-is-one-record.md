---
title: Every action call is one record, with its caller
status: done
depends:
  - task-01-the-audit-port-store-and-list.md
layer: "sdk"
refs:
  - "[code://packages/sdk/src/connectors/channel.ts#L781](../../../../packages/sdk/src/connectors/channel.ts#L781) - the channel's `run`"
  - "[code://packages/sdk/src/connectors/actions.ts#L124](../../../../packages/sdk/src/connectors/actions.ts#L124) - the session's action tool"
---

## Objective

Each path hands the channel its caller, and the channel keeps one record of each call, a refused call included.

## Files

- `UPDATE: packages/sdk/src/types/connectors.ts` - `ActionCaller`, `ActionCall.caller` and `ActionCall.target`.
- `UPDATE: packages/sdk/src/types/host.ts` - `ToolCaller.via` and `ToolCaller.plugin`.
- `UPDATE: packages/sdk/src/connectors/channel.ts` - the `audit` option and the record in `run`.
- `UPDATE: packages/sdk/src/connectors/actions.ts` - the caller of a session's call and of a call with no session.
- `UPDATE: packages/sdk/src/host/tooling.ts` - the owner of a session's call.
- `UPDATE: packages/sdk/src/plugins/plugins.ts` - `toolsFor` names the plugin that asked.
- `UPDATE: packages/server/src/mcp.ts` - `/mcp` says `via: 'mcp'`.
- `UPDATE: docs/plugins/PLUGINS.md` - `call.caller` and `call.target` in the adapter's `run`.

## Steps

1. Add `ActionCaller` and the two members of `ActionCall`.
2. Build the caller in the session's action tool and in `sessionlessActionTools`.
3. Pass `via` and the plugin from `toolsForOwner` and from `/mcp`.
4. Time each call in the channel's `run`, collect the targets, and append the record without waiting on it.

## Validation

- `packages/sdk/test/audit.test.ts` - a session's call, a failure, a refusal, `/mcp` and `toolsFor`.
- `packages/sdk/test/connector-actions.test.ts` - every call now carries its caller.

## Resume

Done, 2026-12-26.
