---
title: A failed or unchanged save loses no secret
status: done
depends:
  - task-09-the-owner-reads-a-named-secret.md
layer: sdk
refs:
  - "[code://packages/sdk/src/connectors/channel.ts#L1549-L1642](../../../../packages/sdk/src/connectors/channel.ts#L1549-L1642) - `putOne`, its journal and `forgetLeft`"
  - "[code://packages/sdk/src/channels/owners.ts#L582-L593](../../../../packages/sdk/src/channels/owners.ts#L582-L593) - `MoveSecretsJournal`, the deletions a move sets aside"
---

## Objective

A save of a connector's settings file as it was read keeps every secret, and writes nothing to the vault.
A put deletes a secret only after the record is stored and its connector opened, and never one the record still references.

## Files

- `UPDATE: packages/sdk/src/connectors/channel.ts` - `putOne` defers each deletion to `forgetLeft`.
- `UPDATE: packages/sdk/test/host-connector-mcp-channel.test.ts` - *a save that changes nothing*.

## Steps

1. Pass a journal to the move, so it sets the old own secrets aside.
2. Add the old owner's secrets of a move to the same list.
3. Delete that list once the put has stored and opened the record, or stored it off.
4. Skip a name the stored record references, and a name this put wrote.

## Validation

- *a save that changes nothing* saves a host and a user connector of three required secrets as read.
- The same block checks an unchanged `connector/update`, and a failed open that loses nothing.
- `pnpm typecheck` and the full `pnpm test` pass.

## Resume

Done on 2026-12-29.
The live loss did not reproduce on the branch at `9f1fd6343` or `6de0145fd`, with Instagram's schema and the daemon's schema check.
The safety net makes the reported state impossible: a deletion follows a successful open, and skips a name the record references.
