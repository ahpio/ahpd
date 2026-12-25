---
title: A grant narrows to rows
domain: plugin
status: built
priority: medium
created: 2026-12-25
revalidated: 2026-12-25
changes:
  - specs/people-roles-and-grants.md
refs:
  - git://44b9c0a3f - the brief a-grant-narrows-to-rows
  - "[code://packages/sdk/src/types/users.ts#L39-L115](../../../../packages/sdk/src/types/users.ts#L39-L115) - `Grant` and `Principal`"
  - "[code://packages/sdk/src/access/users.ts#L325-L400](../../../../packages/sdk/src/access/users.ts#L325-L400) - `grantProblem`, `isGrant`, and `holds`"
  - "[code://packages/sdk/src/access/relay.ts#L95-L120](../../../../packages/sdk/src/access/relay.ts#L95-L120) - `narrowPrincipal` for standing delegations"
  - "[code://packages/sdk/src/plugins/validate.ts#L420-L570](../../../../packages/sdk/src/plugins/validate.ts#L420-L570) - required-grant plugin declarations"
  - "[code://packages/sdk/src/lists/channel.ts#L166-L900](../../../../packages/sdk/src/lists/channel.ts#L166-L900) - `listChannel` snapshots, live diffs, and row reads"
  - "[code://packages/sdk/src/kinds/operations.ts#L490-L575](../../../../packages/sdk/src/kinds/operations.ts#L490-L575) - `invokeOperation` authorization and execution"
  - "[code://packages/sdk/src/lists/processes.ts#L110-L245](../../../../packages/sdk/src/lists/processes.ts#L110-L245) - `processesChannel` visibility and stop checks"
  - "[code://packages/sdk/src/host.ts#L2185-L2215](../../../../packages/sdk/src/host.ts#L2185-L2215) - `openUsersWatch` for live role changes"
---

## Goal

A grant may narrow its reach to matching rows of a plugin list by writing `<subject>:<operation>:<pattern>`.
Operators can allow a person, token, plugin, or delegated bot to view or act on specific rows without granting the whole list.
Enforcement is centralized in the host so every list built with `registerList` gains row-scoped visibility, operations, direct reads, and process controls automatically.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `grep -rnE "can\(|can:|principalOf|holds\(|isGrant|grantProblem|bounded\(" packages/sdk/src packages/server/src` - located every grant parser, checker, `Principal` builder, and non-escalation check.
- `grep -rnE "snapshot\(|subscribers\(|channel\.left" packages/sdk/src` - confirmed `PluginChannel.snapshot` receives `client` and `host.ts` invokes `channel.left(client)`.
- `grep -rnE "options\.users" packages/sdk/src` - confirmed `openUsersWatch` already watches directory changes in `host.ts`.

### Runtime path

```
role / token / delegation -> parseGrant & holds -> Principal.can / canSome -> listChannel / invokeOperation / processesChannel
```

### Gaps

- `grantProblem` rejects any third colon segment, so `<subject>:<operation>:<pattern>` cannot be stored or evaluated.
- `holds` has no structured parser, no segment-aware wildcard matcher, and no exact containment check for non-escalation.
- `mintToken` does not call `grantProblem` before checking `holds`, so an admin could mint invalid grant strings.
- `listChannel` shares one `shown` set per URI across all subscribers and checks only unscoped `<list>:get` at subscribe time.
- `invokeOperation` and `processesChannel` check only unscoped grants and do not reconcile live subscriptions on role changes.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Inline grant syntax `<subject>:<operation>:<pattern>` parsed into a structured `ParsedGrant` | User approved 1A (2026-12-25) | 01 |
| Segment-aware `*` matching that never crosses `/`, rejecting `**`, `:`, spaces, empty, `.`, and `..` segments | User approved 1A constraints (2026-12-25) | 01 |
| Exact segment-by-segment pattern containment in `holds` for non-escalation on tokens, roles, and delegations | User approved non-escalation rule (2026-12-25) | 01 |
| Reject row patterns on built-in host subjects and `*`, and reject patterns on required-grant plugin declarations | User approved unsupported scope rule (2026-12-25) | 01 |
| Independent, additive read (`<list>:get:<pattern>`) and action (`<list>:<op>:<pattern>`) grants | User approved 2A (2026-12-25) | 02 |
| Automatic centralized host enforcement across every `registerList` channel, row read, operation, process, and live reconciliation | User approved 3A (2026-12-25) | 02 |
| List-wide operations (such as `create`) require unscoped grants; `<list>:put:*` never covers unscoped `<list>:put` | User approved list-wide rule (2026-12-25) | 01, 02 |
| Patterns match canonical row keys (`<id>` or `<instance>/<id>`), and deleting then recreating a row id inherits matching grants | User approved canonical identity rule (2026-12-25) | 02, 03 |

## Proposed architecture

- **Data flow** - `parseGrant` splits each grant into `subject`, `operation`, and optional `pattern`; `holds` evaluates operation coverage and exact `patternContains`.
- **Event flow** - `listChannel` tracks `shown` per `(uri, client)` so `changed`, `instanceMoved`, and `reconcile` emit `added`, `changed`, or `removed` per subscriber.
- **State flow** - `openUsersWatch` in `host.ts` triggers `channel.reconcile()` on served channels when the users file changes so revoked row visibility disappears live.
- **Layer responsibilities** - `packages/sdk`: grant parsing, exact containment, `Principal.canSome`, `listChannel`, `invokeOperation`, `processesChannel`, and `host.ts` reconciliation.
- **Source-of-truth files** - [`code://packages/sdk/src/access/users.ts`](../../../../packages/sdk/src/access/users.ts), [`code://packages/sdk/src/lists/channel.ts`](../../../../packages/sdk/src/lists/channel.ts), [`code://packages/sdk/src/kinds/operations.ts`](../../../../packages/sdk/src/kinds/operations.ts), [`code://packages/sdk/src/lists/processes.ts`](../../../../packages/sdk/src/lists/processes.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - Grant parsing and containment](task-01-grant-parsing-and-containment.md) | done | - |
| [02 - List and process enforcement](task-02-list-and-process-enforcement.md) | done | 01 |
| [03 - Tests, docs, and spec updates](task-03-tests-and-docs.md) | done | 02 |

## Risks and tradeoffs

- Hand-built test principals check literal grant inclusion - `canForRow` asks unscoped `can(grant)` first, then scoped `can(grant:rowKey)`, preserving full compatibility.
- Reconciling every watched URI on user file edits re-reads list rows - only watched URIs with active subscribers are reconciled, keeping idle overhead zero.
- Deleted and recreated row ids inherit matching grants - documented in `USERS.md` and `PLUGINS.md` as intended behavior of canonical key matching.

## Resume state

- **Done so far:** Tasks 01, 02, and 03 completed (2026-12-25).
- **Next action:** None; plan is built.
- **Watch out for:** Never accept 3-part grants on required-grant plugin declarations or built-in host subjects.

## Final verification checklist

- [x] `parseGrant`, `grantProblem`, `patternContains`, `holds`, and `holdsAny` pass all unit and non-escalation tests.
- [x] List snapshots, live updates, direct reads, operations, relays, processes, and live role changes enforce row-narrowed grants.
- [x] `tsc -p tsconfig.json --noEmit`, SDK and server builds, boundary checks, prose lint, and VitePress docs build pass.
