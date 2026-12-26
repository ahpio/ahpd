---
title: A plugin call asks its owner
status: done
depends: [task-01-the-list-its-grant-and-its-commands.md]
layer: "sdk, flow, server"
refs:
  - "[code://packages/sdk/src/host/tooling.ts#L3530-L3580](../../../../packages/sdk/src/host/tooling.ts#L3530-L3580) - where a plugin call asks"
  - "[code://packages/flow/src/engine.ts#L456-L470](../../../../packages/flow/src/engine.ts#L456-L470) - the tool node's timeout"
---

## Objective

A flow or plugin call that a rule asks about waits for its owner on the list, and `/mcp` runs as before.

## Files

- `UPDATE: packages/sdk/src/host/tooling.ts` - `askingWhereItAsks` under `ask`; the setting applies to `via: 'plugin'` alone.
- `UPDATE: packages/sdk/src/types/host.ts` - `sessionlessActionAsks` takes `ask`.
- `UPDATE: packages/sdk/src/types/agent.ts` - `ToolCallFacts.wait` and `ToolCallFacts.waiting`.
- `UPDATE: packages/server/src/commands/options.ts` - the key's values and its default `ask`.
- `UPDATE: packages/server/src/config.ts` - the key's type.
- `UPDATE: packages/flow/src/engine.ts` - a tool node's `wait`, and a timeout that pauses while the call waits.
- `UPDATE: packages/flow/src/types.ts` - `wait` on a tool node.
- `UPDATE: packages/flow/src/schema.ts` - the node's `wait` field in the form.
- `UPDATE: packages/sdk/test/action-effects.test.ts` - `ask`, `run`, `refuse` and `/mcp`.

## Steps

1. Add `ask` to the setting and make it the default.
2. Apply the setting to plugin calls alone, and leave `/mcp` running.
3. Under `ask`, wait on the list for the call's owner, with the call's `wait`.
4. Tell the caller when the call starts and stops waiting, and end the wait when its signal aborts.
5. Let a flow's tool node name `wait`, and pause its timeout while the call waits.

## Validation

- `packages/sdk/test/action-effects.test.ts`: a plugin call asks and runs on Allow, fails on Deny and on `wait: 0`; `/mcp` runs.
- `packages/flow/test`: a tool node waits past its timeout while its call waits.
- `pnpm typecheck` and `pnpm build` pass.

## Resume

Done 2026-12-26.
Under `ask`, a plugin's call of a host tool that the operator's rule names asks too, where it was refused before.
The flow engine aborts the call's signal at its timeout, so a call that times out outside a wait leaves no item behind.
