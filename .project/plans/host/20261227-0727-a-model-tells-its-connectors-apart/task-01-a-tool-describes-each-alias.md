---
title: A tool says which connector each alias is
status: done
depends: [task-02-a-check-names-the-account.md]
layer: "sdk"
refs:
  - "[code://packages/sdk/src/connectors/actions.ts](../../../../packages/sdk/src/connectors/actions.ts) - `formOf` and `forSession`"
---

## Objective

An action tool's `connector` argument lists one line for each alias, and a tool with one binding says the line in its description.

## Files

- `UPDATE: packages/sdk/src/connectors/actions.ts` - `bindingLine`, `ActionHost.connector`, and the lines in `forSession`.
- `UPDATE: packages/sdk/src/types/host.ts` - `uri` on `ToolSession`.
- `UPDATE: packages/sdk/src/host/tooling.ts` - the host reads a connector from the refs.
- `UPDATE: packages/sdk/test/connector-actions.test.ts` - the lines with one and with two bindings.

## Steps

1. Write one line per alias from the ref, for the session's owner.
2. Put the lines in the `connector` description, or the one line in the tool's description.
3. Write the cases.

## Validation

- `connector-actions.test.ts` passes.

## Resume

- Built `bindingLine` and the lines in `forSession`, read for the session's owner through `ToolSession.uri`.
- The case of one binding in `connector-actions.test.ts` now ends with `Runs on work: (ap-resend)`.
