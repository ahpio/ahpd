---
title: The host keeps an audit record of each connector action call
domain: plugin
status: built
priority: high
created: 2026-12-26
revalidated: 2026-12-26
changes:
  - specs/plugin-contract.md
creates:
  - specs/audit.md
refs:
  - git://64aee3813 - the last commit that holds the brief the-host-keeps-an-audit-of-what-was-done.md, which this plan covers
  - "[code://packages/sdk/src/usage/usage.ts#L137-L387](../../../../packages/sdk/src/usage/usage.ts#L137-L387) - `fileUsage`, the monthly JSONL store this store copies"
  - "[code://packages/sdk/src/plugins/plugins.ts#L2536](../../../../packages/sdk/src/plugins/plugins.ts#L2536) - `registerUsage`, the port registration `registerAudit` copies"
  - "[code://packages/sdk/src/plugins/validate.ts#L284](../../../../packages/sdk/src/plugins/validate.ts#L284) - the members a port must have"
  - "[code://packages/sdk/src/connectors/channel.ts#L781](../../../../packages/sdk/src/connectors/channel.ts#L781) - the channel's `run`, the one place every action call passes"
  - "[code://packages/sdk/src/connectors/actions.ts#L124](../../../../packages/sdk/src/connectors/actions.ts#L124) - the session's action tool, which builds the caller"
  - "[code://packages/sdk/src/connectors/actions.ts#L267](../../../../packages/sdk/src/connectors/actions.ts#L267) - the sessionless action tools of `/mcp` and `toolsFor`"
  - "[code://packages/sdk/src/plugins/plugins.ts#L1585](../../../../packages/sdk/src/plugins/plugins.ts#L1585) - `toolsForOwner`, which names the plugin that asked"
  - "[code://packages/sdk/src/access/users.ts#L289](../../../../packages/sdk/src/access/users.ts#L289) - the `audit` subject and its `all` operation"
  - "[code://packages/server/src/commands/run.ts#L613](../../../../packages/server/src/commands/run.ts#L613) - the daemon's store, its fold and `x-ahpd/audit/list`"
  - "[code://packages/server/src/rootconfig.ts#L99](../../../../packages/server/src/rootconfig.ts#L99) - `auditKeepMonths` is a root-only key"
---

## Goal

The host keeps one record of each connector action call, as a record in a store and not as log text.
An operator reads who acted, through which path, on which connector, and how the call ended.
An adapter learns who made a call, so work it does later acts for the right person.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `rg "connectors.run|channel.run" packages` - the session tools, the sessionless tools and the tests call the channel's `run`. No other path runs an action.
- `rg "toolsFor|sessionlessTools" packages` - `/mcp` and a plugin's `toolsFor` both build their tools with `sessionlessTools(caller)`.
- `rg "SUBJECTS|OPERATIONS" packages/sdk` - the grant table and the tests that keep it and `docs/sdk/USERS.md` in step.

### Runtime path

```
session tool | /mcp | toolsFor -> ActionCall.caller -> connectorsChannel.run -> adapter.run(call.target) -> Audit.append -> <configDir>/audit/<YYYY-MM>.jsonl -> x-ahpd/audit/list
```

### Gaps

- `ActionCall` carried no caller, and nothing kept a record of a call.
- `ToolCaller` did not say whether `/mcp` or a plugin asked.

## Answers

| What | Source | Task |
| --- | --- | --- |
| An `audit` port shaped like `usage`, `append` and `list`, replaced with `registerAudit(store, 'replace')` | Softov, 2026-12-26: "we need a audit record table like on ahpd. not a log text", "use the common store logic with files for now" | 01 |
| The default store keeps 6 months of files, set in months with `auditKeepMonths`, and `0` keeps all | Softov, 2026-12-26: audit kept 6 months, configurable in months | 01 |
| Every call is kept, reads included | Softov, 2026-12-26: "keep every call" | 02 |
| `x-ahpd/audit/list` needs a new grant `audit:all`, which nobody holds unless a role gives it; `admin` holds it through `*:*` | Softov, 2026-12-26: `audit:all` closed by default | 01 |
| The record is written in the channel's `run`, so a later path, such as a scheduled call, is kept with no change | (defaulted: the one place every action call passes) | 02 |
| A call that `toolsFor` runs is `via: 'plugin'` with the plugin's name, since the host does not know the plugin is a flow | (defaulted: the host names what it knows) | 02 |
| A call the channel refuses before the adapter runs is kept with `ok: false` | (defaulted: a refused call is still a call) | 02 |
| `auditKeepMonths` is a root-only key | (defaulted: a person whose acts the audit holds should not shorten it) | 01 |
| A reader of a connector does not read its records without `audit:all` | (defaulted: closed until Softov decides, because records name who acted) | 01 |

## Proposed architecture

- **Data flow** - each path builds an `ActionCaller` and hands it in `ActionCall.caller`. The channel's `run` gives the adapter `call.target`, times the call and appends one `AuditRecord`.
- **State flow** - `fileAudit` appends one line per record to `<configDir>/audit/<YYYY-MM>.jsonl`, at mode `0600`, and removes month files older than `auditKeepMonths`.
- **Layer responsibilities** - `packages/sdk`: the types, `fileAudit`, `auditMethods`, the channel record and the callers · `packages/server`: the daemon's store, the fold and the config key.
- **Source-of-truth files** - [`code://packages/sdk/src/audit/audit.ts`](../../../../packages/sdk/src/audit/audit.ts), [`code://packages/sdk/src/types/audit.ts`](../../../../packages/sdk/src/types/audit.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - The audit port, store and list](task-01-the-audit-port-store-and-list.md) | done | - |
| [02 - Every action call is one record](task-02-every-action-call-is-one-record.md) | done | 01 |

## Risks and tradeoffs

- The channel always hands the adapter a `call` now, where a session with no folder used to hand none. An adapter that tested `call === undefined` to mean "no session" would read it wrong. No adapter in this repository does.
- The list reads the month files on each page. A large install moves to a database store through `registerAudit`.

## Resume state

- **Done so far:** both tasks, 2026-12-26. See [implemented.md](implemented.md).
- **Next action:** none. The `effect` field came with [the plan for action effects](../20261226-0913-an-action-says-its-effect/plan.md).
- **Open questions:**
  1. Should a person read the records of the connectors they may read, without `audit:all`? - proposed: yes, filtered by the channel's `mayRead`. It shows who acted on a shared connector, so it waits for Softov.
- **Watch out for:** an adapter must name ids only through `call.target`, never text.

## Final verification checklist

- [x] `pnpm vitest run packages/sdk/test/audit.test.ts` passes.
- [x] The tests of the grant table, the config key table and the action tools pass.
- [x] `pnpm typecheck` and `pnpm build` pass.
