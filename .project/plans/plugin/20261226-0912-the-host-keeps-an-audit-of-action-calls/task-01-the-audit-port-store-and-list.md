---
title: The audit port, its file store and its list
status: done
depends: []
layer: "sdk and server"
refs:
  - "[code://packages/sdk/src/usage/usage.ts#L137-L387](../../../../packages/sdk/src/usage/usage.ts#L137-L387) - the store shape to copy"
  - "[code://packages/sdk/src/plugins/validate.ts#L284](../../../../packages/sdk/src/plugins/validate.ts#L284) - the port tables"
---

## Objective

The host has an `audit` port with a monthly JSONL store, `x-ahpd/audit/list` reads it under `audit:all`, and `auditKeepMonths` sets how long files stay.

## Files

- `CREATE: packages/sdk/src/types/audit.ts` - `AuditRecord`, `AuditFilter`, `AuditPage` and the `Audit` port.
- `CREATE: packages/sdk/src/audit/audit.ts` - `fileAudit`, `auditMethods` and `actionAuditRecord`.
- `UPDATE: packages/sdk/src/types/plugin.ts` - the `audit` port key and `registerAudit`.
- `UPDATE: packages/sdk/src/plugins/validate.ts` - the members of the port and its method name.
- `UPDATE: packages/sdk/src/plugins/plugins.ts` - `registerAudit` and the port list.
- `UPDATE: packages/sdk/src/types/host.ts` - `HostOptions.audit`.
- `UPDATE: packages/sdk/src/access/users.ts` - the `audit` subject, with `all` in neither group.
- `UPDATE: packages/server/src/commands/options.ts` - the `auditKeepMonths` key, 6 by default.
- `UPDATE: packages/server/src/rootconfig.ts` - `auditKeepMonths` is root-only.
- `UPDATE: packages/server/src/commands/run.ts` - the daemon's store, the fold and the list command.
- `UPDATE: docs/plugins/PLUGINS.md` - *Audit records* and the `registerAudit` row.
- `UPDATE: docs/sdk/USERS.md` - the `audit` subject row.
- `UPDATE: docs/sdk/HOST.md` - the `auditKeepMonths` row.

## Steps

1. Write the audit types and export them from the package.
2. Write `fileAudit` with one queue for appends, a cursor of month and line, and the removal of old months.
3. Add the `audit` port to the port tables and to `pluginHost`.
4. Add the `audit` subject, with `all` outside both groups.
5. Serve `x-ahpd/audit/list` from the daemon under `audit:all`.
6. Add `auditKeepMonths` as a root-only file key.

## Validation

- `packages/sdk/test/audit.test.ts` - the store, the paging, the removal, the list command and the grant.
- `packages/sdk/test/users.test.ts`, `users-host.test.ts` - the grant table and its page.
- `packages/server/test/config-write-parity.test.ts` - the key classification.

## Resume

Done, 2026-12-26.
