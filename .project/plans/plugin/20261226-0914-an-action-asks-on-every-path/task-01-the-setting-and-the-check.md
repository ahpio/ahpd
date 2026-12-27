---
title: The sessionlessActionAsks setting and its check
status: done
depends: []
layer: "sdk and server"
refs:
  - "[code://packages/sdk/src/host/tooling.ts#L3550](../../../../packages/sdk/src/host/tooling.ts#L3550) - `refusingWhereItAsks`"
---

## Objective

`sessionlessActionAsks: 'refuse'` refuses a sessionless action call that a session would ask about every time, and `run` keeps today's behaviour.

## Files

- `UPDATE: packages/sdk/src/types/host.ts` - `HostOptions.sessionlessActionAsks`.
- `UPDATE: packages/sdk/src/host/tooling.ts` - `refusingWhereItAsks` on each sessionless action tool.
- `UPDATE: packages/server/src/commands/options.ts` - the file key, `run` by default.
- `UPDATE: packages/server/src/rootconfig.ts` - the key is root-only.
- `UPDATE: packages/server/src/commands/run.ts` - the key reaches the host.
- `UPDATE: docs/sdk/HOST.md` - the key's row.
- `UPDATE: docs/server/MCP.md` - connector actions on `/mcp`, and the setting.
- `UPDATE: docs/plugins/PLUGINS.md` - a call with no session.

## Steps

1. Add the option to `HostOptions`.
2. Wrap each sessionless action tool when the option says `refuse` and the host checks the managed rules.
3. Refuse with an error that names the rule, and write an access line.
4. Add the root-only file key and pass it to the host.

## Validation

- `packages/sdk/test/action-effects.test.ts` - the default runs, `refuse` refuses, `handed` runs.
- `packages/server/test/config-write-parity.test.ts` - the key classification.

## Resume

Done, 2026-12-26.
