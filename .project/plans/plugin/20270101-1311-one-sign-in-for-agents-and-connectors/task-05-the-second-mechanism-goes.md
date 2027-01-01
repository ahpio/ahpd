---
title: The terminal sign-in and its side channel are removed
status: doing
depends: [03, 04]
layer: "sdk"
refs:
  - "[code://packages/sdk/src/agents/channel.ts](../../../../packages/sdk/src/agents/channel.ts) - `login`, `loginCode` and the frames to remove"
---

## Objective

Only the shared mechanism is left, the specs say so, and the open pull requests that add a side channel are closed.

## Files

- `UPDATE: packages/sdk/src/agents/channel.ts` - remove `login`, `loginCode` and the login frames.
- `UPDATE: packages/sdk/src/types/agent.ts` - remove `Agent.loginer` and `AgentLogin`.
- `DELETE: packages/agent-acp/src/devicelogin.ts` - its work is done by the flow.
- `UPDATE: .project/specs/agent-backends.md` - the scenarios for the new flow.
- `UPDATE: ahpw src/resources/agents` - remove the terminal sign-in, its bridges and its tests.

## Steps

1. Remove what tasks 03 and 04 replaced.
2. Close the pull requests ahpd #863 and ahpw #261.
3. Correct the specs and the docs.

## Validation

- `npm test` passes.

## Resume

- **Done so far:** the ahpd half, 2027-01-01, in `/github/ahpd.worktrees/sign-in-drops-login`.
  `login`, `loginCode`, `loginer`, `AgentLogin`, `devicelogin.ts`, the echo test and the translations are gone.
  Pull requests ahpd #863 and ahpw #261 are closed.
- **Next action:** the ahpw half, the terminal sign-in in `src/resources/agents`.
