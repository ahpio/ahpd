---
title: Machines delegate on create and start
status: done
depends:
  - task-01-the-host-call.md
layer: "packages/computer"
refs:
  - "[code://packages/computer/src/provider.ts](../../../../packages/computer/src/provider.ts) - create, setState, destroy and the methods"
  - "[code://packages/computer/src/plugin.ts](../../../../packages/computer/src/plugin.ts) - the secret read sites"
  - "[code://packages/computer/src/tools.ts](../../../../packages/computer/src/tools.ts) - the create and state tools"
---

## Objective

A machine's owner gets a `vault:read` delegation for subject `computer:<id>` when they make or start it.
Every secret read names that subject, and destroying the machine removes the delegation.

## Files

- `UPDATE: packages/computer/src/provider.ts` - take a proof on create, setState and destroy, delegate before reading, undelegate on destroy.
- `UPDATE: packages/computer/src/plugin.ts` - name `subject: computer:<id>` on every read, and delegate for a machine made for a session.
- `UPDATE: packages/computer/src/tools.ts` - pass ToolCall.proof.
- `CREATE: packages/computer/test/computer-delegation.test.ts` - create and start make it, a read after the cache is cleared still works, destroy removes it, a read with none is refused.
- `UPDATE: docs/plugins/COMPUTERS.md` - the delegation and what it allows.

## Steps

1. Thread the proof from the methods, the tools, the resource write and a session's machine into create and setState.
2. Delegate `computer:<id>` with `vault:read` for the owner before the first read.
3. Name the subject on every read site.
4. Undelegate on destroy.
5. Write the tests and the docs.

## Validation

- `node tools/test-run.mjs computer` passes.
