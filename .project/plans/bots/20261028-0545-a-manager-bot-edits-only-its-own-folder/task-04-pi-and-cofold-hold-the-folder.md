---
title: pi and cofold hold the folder in every mode
status: todo
depends:
  - task-02-the-host-holds-a-session-to-a-folder.md
layer: "packages/agent-pi, packages/agent-cofold"
refs:
  - "[code://packages/agent-pi/src/session.ts#L578-L583](../../../../packages/agent-pi/src/session.ts#L578-L583) - pi's `decide`, where `alwaysAsks` is read"
  - "[code://packages/agent-cofold/src/turnagent.ts#L421-L428](../../../../packages/agent-cofold/src/turnagent.ts#L421-L428) - cofold's `beforeTool`, where `alwaysAsks` is read"
---

## Objective

pi and cofold refuse a write outside the limit in every mode, before the mode or a remembered approval settles the call.

## Files

- `UPDATE: packages/agent-pi/src/session.ts:578-583` - refuse a write outside the limit in `decide`.
- `UPDATE: packages/agent-cofold/src/turnagent.ts:421-428` - refuse a write outside the limit in `beforeTool`.
- `CREATE: packages/agent-pi/test/agent-pi-folder-limit.test.ts` - the cases for pi.
- `CREATE: packages/agent-cofold/test/agent-cofold-folder-limit.test.ts` - the cases for cofold.

## Steps

1. Read the path of each write tool's input in pi's `decide`, and refuse with the refusal's sentence.
2. Do the same in cofold's `beforeTool`, before it reads a remembered approval.
3. Answer `deny` in every mode, `dontAsk` included.

## Validation

- `packages/agent-pi/test/agent-pi-folder-limit.test.ts`: pi refuses a write outside in `default` and `auto`, and runs a write inside.
- `packages/agent-cofold/test/agent-cofold-folder-limit.test.ts`: the same cases, and a remembered approval does not let it through.
- `node tools/test-run.mjs` passes for `packages/agent-pi` and `packages/agent-cofold`.

## Resume
