---
title: A held request is matched to its call
status: todo
depends: []
layer: "agent-acp"
refs:
  - "[code://packages/agent-acp/src/mapping.ts](../../../../packages/agent-acp/src/mapping.ts) - how an ACP tool call becomes an AHP tool call"
  - npm://@agentclientprotocol/sdk@1.8.0 - the `tool_call` update and what it carries
---

## Objective

A written answer: can the host tell, for an MCP request it holds in the pass-through, which ACP tool call the agent is waiting on?
The answer decides whether task 05 is built.

## Files

- `UPDATE: .project/plans/acp/20261129-0949-an-acp-agent-reaches-mcp-through-the-host/task-01-a-held-request-is-matched-to-its-call.md` - the answer, in its Resume.
- `UPDATE: .project/plans/acp/20261129-0949-an-acp-agent-reaches-mcp-through-the-host/plan.md` - an Answers row with the result.

## Steps

1. Read what an ACP `tool_call` update carries for an MCP tool: its kind, title, `rawInput` and names.
2. Read what the pass-through sees of a `tools/call`: the server, the tool name and its arguments.
3. Run Codex and one other ACP template against a stub MCP server.
4. Record both sides of one call for each agent.
5. Check two calls to the same tool at once, and say whether the two sides still pair one to one.
6. Write the answer as sure, sure only for one call at a time, or not sure, with the evidence.
7. Add the Answers row, and set task 05 to `dropped` with the reason if the answer is not sure.

## Validation

- The Resume holds both sides of one recorded call for each agent.
- The plan's Answers table has the result, and task 05's status agrees with it.

## Resume
