---
title: A person reads their own audit records
status: done
depends: []
layer: "sdk, docs"
refs:
  - "[code://packages/sdk/test/audit.test.ts](../../../../packages/sdk/test/audit.test.ts) - the list and grant cases"
---

## Objective

`x-ahpd/audit/list` answers a caller with `audit:self` their own records, and every built-in role holds the grant.

## Files

- `UPDATE: packages/sdk/src/access/users.ts` - `self` in the `audit` read group, and in `member` and `guest`.
- `UPDATE: packages/sdk/src/audit/audit.ts` - `AUDIT_SELF_GRANT`, `isOwnRecord`, the `self` match and the method.
- `UPDATE: packages/sdk/src/types/audit.ts` - `AuditSelf` and `AuditFilter.self`.
- `UPDATE: packages/sdk/src/index.ts` - the new exports.
- `UPDATE: packages/sdk/src/types/index.ts` - the `AuditSelf` type.
- `UPDATE: packages/sdk/test/audit.test.ts` - the self cases.
- `UPDATE: packages/sdk/test/users.test.ts` - the guest's grants.
- `UPDATE: docs/sdk/USERS.md` - the `audit` row and the built-in roles.
- `UPDATE: docs/plugins/PLUGINS.md` - *Audit records*.
- `UPDATE: .project/specs/audit.md` - the `audit:self` scenario.

## Steps

1. Add `self` to the `audit` subject's read group.
2. Add `audit:self` to the `member` and `guest` roles.
3. Match `filter.self` in the file store.
4. Ask `audit:self` in the method, and let `audit:all` in through `authorize`.
5. Set `self` for a caller without `audit:all`, and filter the page again.

## Validation

- Run `packages/sdk/test/audit.test.ts` for every record, the caller's own, the paging and a store that ignores `self`.
- Run `packages/sdk/test/users.test.ts` and `users-host.test.ts` for the grant table and its page.

## Resume

Done, 2026-12-26.
