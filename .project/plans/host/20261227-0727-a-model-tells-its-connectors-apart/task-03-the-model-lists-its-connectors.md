---
title: The model lists its connectors
status: done
depends: [task-02-a-check-names-the-account.md]
layer: "sdk, docs"
refs:
  - "[code://packages/sdk/src/connectors/actions.ts](../../../../packages/sdk/src/connectors/actions.ts) - the action tools"
---

## Objective

`list_connectors` answers what the session binds: alias, title, adapter, account, state, what bound it and its tools.

## Files

- `UPDATE: packages/sdk/src/connectors/actions.ts` - `listConnectorsTool`.
- `UPDATE: packages/sdk/src/host/tooling.ts` - offer it with the action tools, and say what bound each alias.
- `UPDATE: docs/plugins/PLUGINS.md` - the lines, the tool, the check's `account` and the entry.
- `UPDATE: docs/sdk/TOOLS.md` - when it is offered.
- `UPDATE: .project/pending/connector-switch-checks.md` - the live check.
- `UPDATE: packages/sdk/test/connector-actions.test.ts` - the answer, and no tool for a session that binds nothing.

## Steps

1. Build the tool beside the action tools.
2. Read what bound each alias from the plugins' readers and the start map.
3. Write the docs and the cases.

## Validation

- `connector-actions.test.ts` passes, and the full suite.

## Resume

- Built `listConnectorsTool`, offered beside the action tools, with `ActionHost.boundBy`.
- Tests: `connector-actions.test.ts` passes (19).
