---
title: The list, its grant and its commands
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/host/catalogue.ts#L2244-L2305](../../../../packages/sdk/src/host/catalogue.ts#L2244-L2305) - the session entries a session item is"
  - "[code://packages/sdk/src/host/actions.ts#L100-L240](../../../../packages/sdk/src/host/actions.ts#L100-L240) - the path an answer to a session item takes"
---

## Objective

The host keeps one list of waiting items, served to whoever may answer each one, and answered once from the list or the chat.

## Files

- `CREATE: packages/sdk/src/host/approvals.ts` - the list, its waits, its visibility and its commands.
- `UPDATE: packages/sdk/src/host/context.ts` - `approvals` on the host's context.
- `UPDATE: packages/sdk/src/host.ts` - build the list, put and withdraw a session's entries, serve the commands.
- `UPDATE: packages/sdk/src/host/gate.ts` - `x-ahpd/approvals/list` and `x-ahpd/approvals/answer` need `approval:answer`.
- `UPDATE: packages/sdk/src/access/users.ts` - the `approval` subject, its `answer` operation, and the grant in every built-in role.
- `UPDATE: packages/sdk/src/types/events.ts` - the `approval` event.
- `CREATE: packages/sdk/test/approvals.test.ts` - the list, its visibility and the double-asking cases.

## Steps

1. Write `createApprovals` with `put`, `withdraw`, `wait`, `list`, `answer` and `recheck`.
2. Mirror each `toolConfirmation` and `chatInput` entry as a session item with the same id.
3. Answer a session item through `applyDispatch` as the caller, and refuse a second answer as already answered.
4. Serve the two commands, and send `x-ahpd/approvals/changed` on the root to each connection that may answer.
5. Add `approval:answer` to the grants, the gate and the built-in roles.
6. Raise the `approval` event on each change.

## Validation

- `packages/sdk/test/approvals.test.ts` holds these cases:
- An answer in the chat withdraws the item from the list.
- An answer in the list resolves the chat.
- A kept grant resolves the items it covers.
- Of two answers that race, the second gets an error that says already answered.
- A person sees only the items they may answer.
- `pnpm typecheck` and `pnpm build` pass.

## Resume

Done 2026-12-26.
The list mirrors `toolConfirmation` and `chatInput` entries alone; `toolClientExecution` and `toolAuthentication` wait on no person's answer.
An answer from the list sends its chat action under an origin of its own, `x-ahpd/approvals:<client>`, so the client's own sequence is not touched.
