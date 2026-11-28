---
title: A host tool call has a time limit
created: 2026-11-28
refs:
  - git://6e9bf9a94 - main when the facts were checked
  - "[code://packages/sdk/src/tools/server.ts#L268-L289](../../packages/sdk/src/tools/server.ts#L268-L289) - `tools/call`, which awaits a host tool with no bound"
  - "[code://packages/sdk/src/tools/clientcalls.ts#L118](../../packages/sdk/src/tools/clientcalls.ts#L118) - `DEFAULT_CLIENT_TOOL_TIMEOUT_MS`, 10 minutes, the bound on a client's tool"
  - "[code://packages/sdk/src/tools/clientcalls.ts#L155-L200](../../packages/sdk/src/tools/clientcalls.ts#L155-L200) - how a client's call that runs out ends with an error"
---

# A host tool call has a time limit

A call to one of ahpd's own MCP tools that never finishes ends with an error the model can read.
Today such a call answers nothing, so the model waits out its whole turn with no reason given.
The goal: a host tool call has the same bound a client's tool call has, and ends with `isError` when it runs out.

## What ahpd has today

- `tools/call` at `server.ts:281` runs a host tool with `await run(input)` and no timer.
- A client's tool goes through `runClient`, which has a bound: `DEFAULT_CLIENT_TOOL_TIMEOUT_MS`, 10 minutes, where zero means no limit (`clientcalls.ts:118`, `clientcalls.ts:155-200`).
- A host tool whose promise never settles therefore holds its call until the turn ends.

## Who writes

No open PR on ahpio/ahpd and no other session's worktree changes `packages/sdk/src/tools/` at 6e9bf9a94.

## The change

- A host tool call races the same bound as a client's tool call, 10 minutes by default, set by the same option. (defaulted: the sibling pattern, so the two kinds of call end the same way.)
- When the bound runs out, the call answers `isError` with a sentence that names the tool and the bound.
- The host logs the call that ran out once, with the tool's name.
