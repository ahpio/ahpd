---
title: The host keeps an audit of what was done, as records in a store
created: 2026-12-26
refs:
  - git://7b3ce808b - the commit of ahpd the facts were checked at
  - "[code://packages/sdk/src/usage/usage.ts#L137-L387](../../packages/sdk/src/usage/usage.ts#L137-L387) - `fileUsage`, monthly JSONL files behind the `usage` port, the shape to copy"
  - "[code://packages/sdk/src/usage/usage.ts#L413](../../packages/sdk/src/usage/usage.ts#L413) - one record appended per line, at mode `0600`"
  - "[code://packages/sdk/src/types/plugin.ts#L1791](../../packages/sdk/src/types/plugin.ts#L1791) - `registerUsage`, how a plugin replaces a file store"
  - "[code://packages/sdk/src/types/connectors.ts#L509-L523](../../packages/sdk/src/types/connectors.ts#L509-L523) - `ActionCall`, which carries no caller"
  - "[code://packages/sdk/src/connectors/channel.ts#L767-L793](../../packages/sdk/src/connectors/channel.ts#L767-L793) - an action's run, which keeps only an alert on failure"
  - "[code://packages/sdk/src/host/tooling.ts#L3711-L3723](../../packages/sdk/src/host/tooling.ts#L3711-L3723) - the `tool_call` event, fired and not stored"
  - "[code://packages/sdk/src/host/accesslines.ts](../../packages/sdk/src/host/accesslines.ts) - access decisions, written as text lines in the host log"
  - "[code://packages/services/src/plugin.ts#L109-L111](../../packages/services/src/plugin.ts#L109-L111) - the services plugin's own `changes.jsonl`"
  - "[code://.project/ideas/a-sqlite-store.md](../ideas/a-sqlite-store.md) - the sqlite plugin that takes the file stores over"
  - "[code://.project/briefs/an-instagram-connector.md](an-instagram-connector.md) - the first adapter that needs it"
---

# The host keeps an audit of what was done, as records in a store

Softov wants each act done through the host kept as a record, not as a line of log text.
A record can be read back, filtered and counted.
Softov, 2026-12-26: "we need a audit record table like on ahpd. not a log text".
Softov, 2026-12-26: "can be jsonl, latter sqlite. use the common store logic with files for now".
The first acts are connector action calls, because every adapter has them and none of them is kept today.
The Instagram connector needs it first, and WhatsApp and the Activepieces pieces gain it at once.

## What others do

- **The usage store in ahpd** is the reference. `fileUsage` appends one JSON record per line to `<configDir>/usage/<YYYY-MM>-<kind>.jsonl` at mode `0600`, and keeps totals in memory. A plugin replaces it with `registerUsage(store, 'replace')`.
- **The sqlite idea** takes each file store over through its port, so one daemon's state is one database. An audit port joins that list.

## What ahpd has today

- A connector action's run raises an alert on the connector row when it fails and clears it when one succeeds. The alert is in memory and has no history.
- `ActionCall` carries `files` and `setContent`. The adapter does not learn who called, from which session or through which path.
- The host fires a `tool_call` event with the session, the chat, the tool, `ok` and the error. Nothing stores it.
- Access decisions are text lines in the host log, in a format that beorn's tools read.
- The services plugin appends its own audit to `<configDir>/services/changes.jsonl`.
- A call through `/mcp` or through `toolsFor`, as a flow makes it, fires no `tool_call` event.

## Who writes

- `packages/sdk/src/connectors` and `packages/sdk/src/host/tooling.ts` have no other open branch at `7b3ce808b`.
- The services plugin owns `changes.jsonl`. This change does not move it.
- beorn's fork reads the access lines. This change does not touch them.

## The change

- The host has an `audit` port, with the same shape as `usage`: `append(entry)` and `list(filter)`.
- The default store appends to `<configDir>/audit/<YYYY-MM>.jsonl` at mode `0600`, one record per line. A plugin replaces it with `registerAudit(store, 'replace')`, and the sqlite plugin is the first such plugin.
- The host writes one record for each connector action call, on every path: a session, `/mcp`, a flow through `toolsFor`, and a scheduled tool call.
- A record holds:

| Field | What it is |
| --- | --- |
| `at` | When the call ended, as an ISO time |
| `kind` | `action` now. Other kinds come later |
| `actor` | Whose work it was: the owner, and the person when one acted |
| `via` | `session`, `mcp`, `flow`, `automation` or `bot` |
| `session`, `chat`, `toolCall` | Where it was called from, when a session called it |
| `connector`, `adapter`, `action` | What ran |
| `effect` | `read`, `write` or `destructive`, when the capability declares it |
| `targets` | The ids the adapter names, such as a comment id or a media id |
| `ok`, `error` | The outcome, with an error cut to 500 characters |
| `ms` | How long the call took |

- A record never holds a secret, a token or the call's input. An adapter adds only ids to `targets`, through the `ActionCall` it is handed.
- `ActionCall` carries the caller, so an adapter that acts later, as a publish job does, knows whom it acts for.
- `x-ahpd/audit/list` reads records by time, connector, actor or action, page by page. A reader sees the records of the connectors they may read. `audit:all` reads every record.
- A connector's view may show its last records, through the same list.
- The default store keeps 6 months of files and removes an older month file at start and when a month turns.
  The `auditKeepMonths` setting changes it, and `0` keeps every file. Softov, 2026-12-26: "6 months default".
  A month is the unit because a file is a month. A store in a database, such as sqlite, may count in days.

## Decided

- Every call is kept, reads included. Softov, 2026-12-26: "keep every call".

## Open points

1. **What moves in later.** The access lines and the services plugin's `changes.jsonl` could become kinds of this store.
   So could other acts, such as a connector put or a vault write. Each is its own change.
