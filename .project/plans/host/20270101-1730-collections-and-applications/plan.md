---
title: Collections and applications
domain: host
status: active
priority: medium
created: 2027-01-01
revalidated: 2027-01-01
creates:
  - specs/collections-and-applications.md
refs:
  - "[code://packages/sdk/src/types/lists.ts](../../../../packages/sdk/src/types/lists.ts) - `ListDeclaration`, `ListKind` and `ServedList`, which a definition becomes"
  - "[code://packages/sdk/src/host.ts#L2260-L2272](../../../../packages/sdk/src/host.ts#L2260-L2272) - `portMoved`, which refused a scheme that came while the host ran"
  - "[code://packages/server/src/commands/run.ts](../../../../packages/server/src/commands/run.ts) - `refoldAgents`, the pattern a change of collections follows"
  - file:///github/ahp-review/briefs/dynamic-kinds/proposal-declarative-lists.md - the collections proposal
  - file:///github/ahp-review/briefs/dynamic-kinds/proposal-applications.md - the applications proposal
---

## Goal

A person or an agent writes a list as JSON, with its kinds.
The daemon serves it, and keeps its rows, with no plugin and no restart.
A second, separate document composes views over any resources into an application.
The ahpw plan of the same name draws both.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Runtime path

```
row create on x-ahpd-collections:// -> createCollections.put -> record store
  -> served lists edited in place -> refoldCollections -> host.replace -> list channel
  -> client reads x-ahpd-col-<name>://
```

### Gaps

- A plugin's lists are fixed when it loads, so a list could not be added while the host ran.
- `host.replace` refused a fold that adds or removes a resource scheme.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Reuse the list channel, with one new list of definitions | Softov, 2027-01-01, "reuse channel" as recommended | 01 |
| The built-in server module serves definitions, not a plugin | Softov, 2027-01-01, option A | 01 |
| Derived lists carry the prefix `col-` | Softov, 2027-01-01 | 01 |
| `collection:put` creates and only root holds it by default | Softov, 2027-01-01, "Nobody but root" | 01 |
| A list may have no shortcut: `display.placement: 'hidden'` | Softov, 2027-01-01 | 02 |
| Applications are independent of lists and kinds | Softov, 2027-01-01 | 03 |
| Group by, open link, relations, paging and row limits are wanted | Softov, 2027-01-01, "group is good to have, open, relation, paging, row-level limit" | 04 to 08 |
| `ui://` pages follow the MCP Apps mechanism and are not designed apart | Softov, 2027-01-01 | idea `ui-pages-and-mcp-apps` |
| The open design questions are answered after the next fixes | Softov, 2027-01-01 | - |

## Proposed architecture

- **Data flow** - a definition is a record under `collections`, its rows are records under `collection-rows`.
- **Event flow** - a change calls the daemon's fold, which the host takes with `replace`.
- **Layer responsibilities** - `@ahpd/sdk`: the format, the checks, the manager, the served lists. `@ahpd/server`: the record store, the name check, the fold.
- **Source-of-truth files** - [`code://packages/sdk/src/collections/collections.ts`](../../../../packages/sdk/src/collections/collections.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - collections](task-01-collections.md) | done | - |
| [02 - hidden placement](task-02-hidden-placement.md) | done | - |
| [03 - applications](task-03-applications.md) | done | - |
| [04 - group by](task-04-group-by.md) | todo | - |
| [05 - open link](task-05-open-link.md) | todo | - |
| [06 - relations](task-06-relations.md) | todo | - |
| [07 - paging](task-07-paging.md) | todo | - |
| [08 - row limits](task-08-row-limits.md) | todo | - |

## Risks and tradeoffs

- The `col-` prefix is exempt from the scheme fold check. A plugin cannot take it, which is checked by a test.
- A definition holds no secret field. The managed store keeps plain records.

## Resume state

- **Done so far:** the three ahpd tasks, 2027-01-01. Verified by 12 new tests, 1236 existing list, plugin and tunnel tests, and a real daemon: create, read, run an operation, restart, archive.
- **Next action:** the ahpw plan of the same name draws collections and applications.
- **Open questions:**
  1. Whether a managed row may limit who reads it - proposed: not yet.
- **Watch out for:** a scheme that starts with `col-` comes and goes without a restart. Any other scheme still needs one.

## Final verification checklist

- [x] The daemon serves a created definition with no restart, over a real socket.
- [x] The definition and its rows are there after a restart.
- [ ] ahpw draws the lists and the applications.
