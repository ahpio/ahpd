---
title: A refused call waits on its sign-in
status: dropped
depends: [task-01-a-held-request-is-matched-to-its-call.md, task-04-an-acp-agent-uses-the-pass-through.md]
layer: "sdk, agent-acp"
refs:
  - https://github.com/microsoft/vscode/blob/6d819674258f/src/vs/platform/agentHost/node/copilot/copilotAgentSession.ts#L7008-L7060 - VS Code holds an MCP call on a sign-in and dispatches `chat/toolCallAuthRequired`
  - "[code://packages/sdk/src/tools/server.ts](../../../../packages/sdk/src/tools/server.ts) - the pass-through of task 03"
---

## Objective

On a 401 from upstream, the pass-through holds the agent's request.
The tool call waiting on it moves to `auth-required`, so the session needs input.
After a sign-in, the request goes again with the new token, and the call goes on.

## Files

- `UPDATE: packages/sdk/src/tools/server.ts` - the proxy holds a request on a 401 until a token arrives or the hold ends.
- `UPDATE: packages/agent-acp/src/session/handlers.ts` - the matched tool call gets `chat/toolCallAuthRequired`, and moves back to running on the token.
- `CREATE: packages/agent-acp/test/agent-acp-held-call.test.ts` - a call that waits and goes on.

## Steps

1. Build this task only if task 01's answer is sure; else set it `dropped`, with the reason.
2. Hold a `tools/call` that upstream answered 401, keep its body, and tell the session which server and tool.
3. Dispatch `chat/toolCallAuthRequired` on the tool call that task 01's match names, with the server's `auth`.
4. Send the held request again when a token for that server arrives, and pass the answer on.
5. End the hold at the call's own bound, and answer the 401 then.

## Validation

- `agent-acp-held-call.test.ts`: a call refused with 401 shows `auth-required`, and the session needs input.
- `agent-acp-held-call.test.ts`: a token goes in, and the call completes with the server's answer.
- `agent-acp-held-call.test.ts`: no token comes, and the agent gets the 401 at the bound.
- The sdk and agent-acp suites pass through the test queue.

## Resume

Dropped. Task 01 answered not sure: no ACP field pairs a held pass-through request with the `tool_call` waiting on it across agents. Codex puts its ACP `toolCallId` in the MCP request's `params._meta.callId`, an exact pair. Qwen sends no such field, so two calls to one tool cannot be told apart. Marking the wrong call `auth-required` would tell somebody to sign in for a call that is not the one refused. See `task-01-a-held-request-is-matched-to-its-call.md`.
