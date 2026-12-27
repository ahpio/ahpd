---
title: Connectors get commands from their operations
domain: daemon
status: built
priority: medium
created: 2026-12-27
revalidated: 2026-12-27
refs:
  - "[code://packages/sdk/src/connectors/channel.ts](../../../../packages/sdk/src/connectors/channel.ts) - the connectors channel: `put`, `check`, `toggleOne`, `removeOne` and the operations it lists"
  - "[code://packages/sdk/src/kinds/operations.ts](../../../../packages/sdk/src/kinds/operations.ts) - `kindOperations`, the `<kind>/<verb>` convention, and `invokeOperation`, which runs one operation"
  - "[code://packages/server/src/commands/run.ts](../../../../packages/server/src/commands/run.ts) - builds the served facts, the connectors channel and the one `invokeOperation` command"
  - "[code://packages/server/src/commands/served.ts](../../../../packages/server/src/commands/served.ts) - `ServedFacts` and `servedRegistry`, the commands under `/api`"
  - "[code://packages/server/src/commands/registry.ts](../../../../packages/server/src/commands/registry.ts) - `cliRegistry`, the commands at the terminal"
  - "[code://packages/server/src/commands/plugin.ts#L188-L232](../../../../packages/server/src/commands/plugin.ts#L188-L232) - a terminal command that calls the recorded daemon's `/api`, the pattern the local commands copy"
  - "[code://packages/server/src/commands/vault.ts#L166-L204](../../../../packages/server/src/commands/vault.ts#L166-L204) - a secret on standard input at the terminal, and in the body over `/api`"
  - briefs/each-kind-gets-commands-from-its-operations.md - the brief this plan builds the first part of
---

## Goal

A person manages connectors from a shell: `ahpd connector list`, `create`, `update`, `remove`, `enable`, `disable` and `check`.
Each command is also an `/api` route.
Both run the connectors channel's own operations, so the CLI, `/api`, AHP and ahpw's buttons do the same thing.
This is the first kind of the brief [each kind gets commands from its operations](../../../briefs/each-kind-gets-commands-from-its-operations.md).

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `rg "x-ahpd-connectors" ahpw/src ahpapp/src ahp-desk/src ahpc/src` - only ahpw reads the channel, and it draws a row's buttons from the listed operations, so no id is hard-coded there.
- `rg "operationId: '(enable|disable|remove)'" packages/*/test` - the connectors channel tests name the old ids.

### Runtime path

```
ahpd connector create -> /api/connector/create on the recorded daemon -> ServedFacts.invoke -> invokeOperation -> connectors channel run -> putOne -> collection, vault, open, check
```

### Gaps

- `x-ahpd-connectors` lists `enable`, `disable` and `remove` with no kind prefix, and no create, update or check operation.
- `ServedFacts` reaches no channel, so a served command cannot run an operation.
- No command manages a connector.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Connectors come first | Softov, 2026-12-26: "we can start by doing the connector commands" | 03 |
| A built-in kind's commands are declared in the code, from its operations | Softov, 2026-12-27: "build-in can be declared inside, since 'its' buildin" | 03 |
| A plugin's kind gets its commands from the running daemon's manifest | Softov, 2026-12-27: "Ask running daemon" | later plan |
| `put` splits into `connector/create`, which refuses an id that exists, and `connector/update`, both run by `x-ahpd/invokeOperation`. `x-ahpd/connectors/put` stays | Softov, 2026-12-27: "we also need to split put into create/update" | 01 |
| Every connector operation id takes the prefix `connector/` | Softov, 2026-12-27: "yes, renaming the id" | 01 |
| `/api` allows what AHP allows, with the same grants | Softov, 2026-12-27: "Same as AHP" | 02 |
| `connector/remove` keeps the grant `connector:remove` | (defaulted: no person's grants change) | 01 |
| `connector/update` keeps every field it is not sent: the adapter, the owner, the title, the tags and each config value, secrets as well. A new adapter starts from an empty config | (defaulted: an edit of one value keeps the rest, as a form does) | 01 |
| `connector/check` is offered on an open connector only | (defaulted: the check needs an open connector) | 01 |
| A terminal command sends its input to the recorded daemon's `/api`, and says to turn on `httpApi` when the record has none | (defaulted: as `plugin apply`) | 03 |
| A secret value comes on standard input at the terminal, with `--secret <field>` naming its field | (defaulted: as `vault set`) | 03 |
| `create` takes `--owner`, and `host` when none is given | (defaulted: the terminal's caller is the host's owner) | 03 |
| `--from-file` takes the whole record as JSON or YAML, or `-` for standard input, read at the terminal | Softov, 2026-12-27: "maybe --from-file?", and the whole record over the config alone | 03 |
| A flag beside `--from-file` wins, and an object such as `config` is merged one level | Softov, 2026-12-27: "--flag override the --from-file" | 03 |
| `connector/update` does not change the adapter, and refuses one that differs | Softov, 2026-12-27: "I dont think the 'adapter' could be editable" | 01 |
| Each row lists its own Edit, with its adapter's fields under `config` and none required, in `rowOperations` | Softov, 2026-12-27: "onto edit it does not show settings" | 01 |
| `connector/signin` is offered only for an adapter with a sign-in flow, never for a typed key | Softov, 2026-12-27: "connectors that support only keys aren't sign process" | 01 |
| Sign-in is in this plan, at the terminal as `ahpd connector signin` and in ahpw as the row's button | Softov, 2026-12-27: "Sign-in operation now" | 03 |
| ahpw keeps Edit visible on the connector page | Softov, 2026-12-27: "do not hide edit for now" | ahpw |
| A key `--from-file` does not take is refused by name, and an `id` in it is ignored for the one on the line | (defaulted: a misspelled key would send nothing and say nothing) | 03 |

## Proposed architecture

- **Data flow** - The CLI builds the input from its flags and standard input, and posts it to `/api/connector/<op>`. The served command calls `ServedFacts.invoke` with the caller. `invoke` runs the same `authorize` and `handle` that `x-ahpd/invokeOperation` runs over AHP.
- **State flow** - The connectors channel stays the one writer of the records and the vault. A command holds no state.
- **Layer responsibilities** - sdk: the operations, their input and their runs · server: the commands, the served facts and the call to `/api`.
- **Source-of-truth files** - [`code://packages/sdk/src/connectors/channel.ts`](../../../../packages/sdk/src/connectors/channel.ts), [`code://packages/server/src/commands/kinds.ts`](../../../../packages/server/src/commands/kinds.ts) once task 03 writes it.

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - connector operations](task-01-connector-operations.md) | done | - |
| [02 - served invoke](task-02-served-invoke.md) | done | 01 |
| [03 - connector commands](task-03-connector-commands.md) | done | 02 |
| [04 - docs](task-04-docs.md) | done | 03 |

## Risks and tradeoffs

- ahpw draws a button for each operation a row offers, so `connector/update` and `connector/check` appear as buttons beside ahpw's own form. That is an ahpw change, recorded in `deferred.md` when this plan closes.
- The terminal's command and the served one take different input for a secret, as `vault set` does. `--remote` reads the served one, so a secret goes in `--config` there.

## Resume state

- **Done so far:** every task, 2026-12-27.
- **Next action:** none; [deferred.md](deferred.md) holds what waits.
- **Open questions:** none.
- **Watch out for:** the connectors channel file is large, and its line numbers move often. Search for the symbol, not the line.

## Final verification checklist

- [ ] `pnpm -r build` passes.
- [ ] The sdk and server tests pass.
- [ ] `ahpd connector create`, `list`, `update`, `check`, `disable`, `enable` and `remove` work against a running daemon.
