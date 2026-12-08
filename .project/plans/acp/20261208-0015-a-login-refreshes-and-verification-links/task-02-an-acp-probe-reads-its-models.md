---
title: An ACP probe reads its models
status: blocked
depends: [task-01-a-login-reads-the-agent-again.md]
layer: agent-acp
refs:
  - "[code://packages/agent-acp/src/agent.ts#L197-L206](../../../../packages/agent-acp/src/agent.ts#L197-L206) - the probe that answers no models today"
  - "[code://packages/agent-acp/src/antigravity.ts#L176-L201](../../../../packages/agent-acp/src/antigravity.ts#L176-L201) - `readAntigravityUsage`, the row-named reader a model reader would copy"
---

## Objective

An ACP agent's probe answers its models with no session, so the probe task 01 runs after a login shows them.

## Files

- `UPDATE: packages/agent-acp/src/agent.ts` - the probe answers the models its source reads.

## Steps

1. Wait for Softov's answer on the model source, in the plan's *Resume state*.

## Validation

- Written once the source is chosen.

## Resume

Blocked 2026-12-08: no ACP call names models outside `session/new`, and the three sources each have a cost only Softov can weigh. The question was parked because this session cannot ask it.
