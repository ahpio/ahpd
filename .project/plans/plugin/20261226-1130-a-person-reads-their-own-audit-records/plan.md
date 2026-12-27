---
title: A person reads their own audit records
domain: plugin
status: built
priority: high
created: 2026-12-26
revalidated: 2026-12-26
requires:
  - plans/plugin/20261226-0912-the-host-keeps-an-audit-of-action-calls/plan.md
changes:
  - specs/audit.md
refs:
  - "[code://packages/sdk/src/access/users.ts](../../../../packages/sdk/src/access/users.ts) - the `audit` subject, and the built-in roles that now hold `audit:self`"
  - "[code://packages/sdk/src/audit/audit.ts](../../../../packages/sdk/src/audit/audit.ts) - `auditMethods`, `isOwnRecord` and the `self` filter"
  - "[code://packages/sdk/src/types/audit.ts](../../../../packages/sdk/src/types/audit.ts) - `AuditFilter.self` and `AuditSelf`"
  - "[code://packages/sdk/src/utils/values.ts](../../../../packages/sdk/src/utils/values.ts) - `ownerOfPrincipal`, the owner a caller's records carry"
---

## Goal

A person reads the audit records of their own acts and of what is theirs, with no grant written for them.
Their bots' calls and their scheduled calls are theirs.
A team's records stay with `audit:all`.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `rg -n "BUILT_IN|groups:" packages/sdk/src/access/users.ts` - the built-in roles name each grant they hold, and `push:write` is the self-scoped one `member` holds.
- `rg -n "owner" packages/sdk/src/connectors/actions.ts` - a session's call records the session owner, so a bot's call carries `user:<id>` when a person owns the bot.

### Runtime path

```
client -> x-ahpd/audit/list -> grant audit:self, or authorize audit:all -> filter.self -> store.list -> each record checked again -> page
```

### Gaps

- `x-ahpd/audit/list` answered nobody without `audit:all`.

## Answers

| What | Source | Task |
| --- | --- | --- |
| `audit:self` reads the records whose actor person is the caller, or whose actor owner is `user:<id>`, as their bots' and scheduled calls' are | Softov, 2026-12-26: "a person sees audit records of their own acts, and also records of things that are theirs: their bots, their scheduled calls/automations" | 01 |
| Team-owned records are not among them; only `audit:all` reads those | Softov, 2026-12-26: "Team-owned things are NOT included (only `audit:all` sees those)" | 01 |
| `audit:self` is on by default: it is in the read group, and `member` and `guest` name it | Softov, 2026-12-26: "ENABLED BY DEFAULT for every user (put it in the default/read grant group the way other self-scoped grants are given)" | 01 |
| `audit:all` stays as built, and `x-ahpd/audit/list` filters to the caller's records when they hold only `audit:self` | Softov, 2026-12-26 | 01 |
| A role of the file's own holds `audit:self` only when it names it, `audit:read` or `*:read` | (defaulted: a role lists what it holds, as every other built-in grant) | 01 |
| A role that names `audit:all` and not `audit:self` still reads every record | (defaulted: `authorize` lets `audit:all` in) | 01 |
| The host checks each record of the page again, so a store that ignores `self` shows no other person's record | (defaulted: a store a plugin brought may not know the field) | 01 |
| A plugin principal with `audit:self` reads the records whose owner is `plugin:<name>` | (defaulted: its owner, as `ownerOfPrincipal` names it) | 01 |

## Proposed architecture

- **Data flow** - the method sets `filter.self` to the caller's owner and person, the store matches it, and the method filters the page again.
- **Layer responsibilities** - sdk: the grant, the filter and the method · server: none.
- **Source-of-truth files** - [`code://packages/sdk/src/audit/audit.ts`](../../../../packages/sdk/src/audit/audit.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - A person reads their own audit records](task-01-a-person-reads-their-own-records.md) | done | - |

## Risks and tradeoffs

- A store that ignores `self` answers short pages, and may answer an empty page with a `next`. The default store applies the filter itself.
- A custom role that lists neither `audit:self` nor a read group gives no audit records. Every other built-in grant reaches a custom role the same way.

## Resume state

- **Done so far:** task 01, 2026-12-26. See [implemented.md](implemented.md).
- **Next action:** none.
- **Open questions:** none.
- **Watch out for:** a bot's record is the person's only when the bot's owner is `user:<id>`; a team's bot is the team's.

## Final verification checklist

- [x] `pnpm vitest run packages/sdk/test/audit.test.ts packages/sdk/test/users.test.ts packages/sdk/test/users-host.test.ts` passes.
- [x] `pnpm typecheck` and `pnpm build` pass.
