---
title: Audit records
status: current
covers:
  - packages/sdk/src/types/audit.ts
  - packages/sdk/src/audit/audit.ts
  - packages/sdk/src/connectors/channel.ts
  - packages/sdk/src/connectors/actions.ts
refs:
  - "[code://packages/sdk/src/types/audit.ts](../../packages/sdk/src/types/audit.ts) - `AuditRecord`, `AuditFilter` and the `Audit` port"
  - "[code://packages/sdk/src/audit/audit.ts#L85](../../packages/sdk/src/audit/audit.ts#L85) - `fileAudit`, the monthly JSONL files"
  - "[code://packages/sdk/src/audit/audit.ts#L243](../../packages/sdk/src/audit/audit.ts#L243) - `auditMethods`, `x-ahpd/audit/list`"
  - "[code://packages/sdk/src/connectors/channel.ts#L781](../../packages/sdk/src/connectors/channel.ts#L781) - the channel's `run`, which writes one record per call"
  - "[code://packages/sdk/src/connectors/actions.ts#L250](../../packages/sdk/src/connectors/actions.ts#L250) - `callerOf`, the caller of a call with no session"
  - "[code://packages/server/src/commands/run.ts#L613](../../packages/server/src/commands/run.ts#L613) - the daemon's store and `auditKeepMonths`"
---

The audit is the host's record of each act done through it, kept as records and not as log text.
The first kind is `action`: one record for each connector action call, on every path.
The default store `fileAudit` keeps monthly JSON lines files, and a plugin replaces it with `registerAudit`.
`x-ahpd/audit/list` reads the records, and needs `audit:all`.
The record fields are in [PLUGINS.md](../../docs/plugins/PLUGINS.md#audit-records).

## Scenarios

### Every action call is one record

WHEN a session's tool, a `/mcp` tool or a plugin's `toolsFor` tool runs a connector action
THEN the connectors channel appends one `action` record when the call ends
AND `via` is `session`, `mcp` or `plugin`, and `host` for a call that carried no caller
AND a call that the channel refuses before the adapter runs is kept with `ok: false`.

### A record holds no input and no secret

WHEN the channel keeps a record
THEN it holds the caller, the connector, the adapter, the action, the outcome and the time taken
AND it holds the action's `effect` when its capability declares one
AND it holds the ids the adapter named through `call.target`, at most 50
AND it holds no input, no secret and no token
AND an error is cut to 500 characters.

### The adapter learns its caller

WHEN the host runs an action
THEN `call.caller` says the path, the owner, the person, and the session, chat and call where a session made it
AND `call.target` is given on every call.

### Month files are kept for a set time

WHEN the daemon starts, or a record lands in a new month
THEN `fileAudit` removes the month files older than `auditKeepMonths` months, 6 by default
AND `auditKeepMonths: 0` keeps every file
AND each file is written at mode `0600`.

### Reading the records needs audit:all

WHEN a person sends `x-ahpd/audit/list`
THEN the host answers only when the person holds `audit:all`
AND `audit:all` is in neither group, so `audit:read` and `*:read` do not hold it
AND `admin`, which holds `*:*`, holds it.

### A page of records

WHEN `x-ahpd/audit/list` is sent with a filter
THEN the answer is `{ records, next? }`, newest first, 100 by default and 500 at most
AND `next` is a cursor that a record written later does not move.

## Known gaps

- A person cannot read the records of the connectors they may read without `audit:all`, and a connector's view lists no records yet. See [deferred.md](../plans/plugin/20261226-0912-the-host-keeps-an-audit-of-action-calls/deferred.md).
