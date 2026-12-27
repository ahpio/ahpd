---
title: A model tells its connectors apart
domain: host
status: built
priority: medium
created: 2026-12-27
revalidated: 2026-12-27
requires:
  - plans/host/20261227-0504-a-connector-is-switched-in-a-session/plan.md
refs:
  - "[code://packages/sdk/src/connectors/actions.ts](../../../../packages/sdk/src/connectors/actions.ts) - `formOf`, the action tools and their per-session shape"
  - "[code://packages/sdk/src/connectors/channel.ts](../../../../packages/sdk/src/connectors/channel.ts) - `checkOne`, the row and the refs"
  - "[code://packages/sdk/src/types/connectors.ts](../../../../packages/sdk/src/types/connectors.ts) - `CheckResult` and `ConnectorRef`"
  - "[code://packages/sdk/src/host/connectorswitches.ts](../../../../packages/sdk/src/host/connectorswitches.ts) - the switch entry a client draws"
  - "[code://packages/whatsapp/src/adapter.ts](../../../../packages/whatsapp/src/adapter.ts) - the WhatsApp check"
  - "[code://packages/instagram/src/plugin.ts](../../../../packages/instagram/src/plugin.ts) - the Instagram check"
---

## Goal

A model with several connectors of one service can tell which account each alias is, and which one is not open.
Softov hit it live: three WhatsApp connectors were switched on, and the agent could not tell which was the business number ending 6777.

## Reconnaissance

### Gaps

- The `whatsapp_*` tools name the aliases and nothing else.
- A check says whether a connector works, and not which account it is.
- The model has no way to read a connector's state.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Each alias is described in the tool: one line with the alias, the title, the adapter, the account and a state that is not ready; one binding puts the line in the tool's description | Softov, 2026-12-27: "I think all tree." | 01 |
| A check may say which account the connector is, and the channel keeps it on the row and the ref | Softov, 2026-12-27: "I think all tree." | 02 |
| A host tool lists the session's connectors | Softov, 2026-12-27: "I think all tree." | 03 |
| The account label reaches the model in the tool definitions | Softov, 2026-12-27, accepted with the three | 01 |
| The account is one line of at most 120 characters | (defaulted: the size the brief named) | 02 |
| A check that answers `ok` with no account clears it, a failed or unreachable check keeps it, and closing the connector drops it | (defaulted: a connector that fails is still that account, and an edit may name another) | 02 |
| The account is a row field `account` beside `state`, and `account` on `ConnectorRef` | (defaulted: the row already says the state there) | 02 |
| The switch entry's `name` and `vscode.mcpServerDisplayName` are `title · account`, and `_meta` holds `ahpd.connectorAccount` | (defaulted: VS Code and ahpw draw only the name; an MCP server customization has no description) | 02 |
| WhatsApp's check reads the number with one Graph call on the connector's token: `display_phone_number · verified_name` | (defaulted: the same call proves the token) | 02 |
| Instagram's check returns `@username`, the username it already reads on each login | (defaulted: the same read finds the account) | 02 |
| The tool is `list_connectors`, read-only, offered to a session that binds at least one connector | (defaulted: named as `list_agents` and `list_models`; nothing to list otherwise) | 03 |
| It lives beside the action tools, not among the session tools | (defaulted: it reads the bindings, and the session tools' keys do not switch it) | 03 |
| A state reads `ready`, `not open`, `could not be opened`, `switched off`, `its credential was refused`, `no plugin serves its adapter` or `not found` | (defaulted: the connector's states in plain words) | 01 |
| A connector the session's owner may not read is named by its alias and adapter alone | (defaulted: no other person's title or account reaches the model) | 01 |
| `boundBy` is `switch`, `start` or `plugin` | (defaulted: the three roads a binding takes) | 03 |

## Proposed architecture

- **Data flow** - a check's `account` goes on the channel's row and ref; the action tools and `list_connectors` read the ref through `ActionHost.connector`.
- **Layer responsibilities** - `packages/sdk`: the result, the channel, the tools · `packages/whatsapp` and `packages/instagram`: the account.
- **Source-of-truth files** - [`code://packages/sdk/src/connectors/actions.ts`](../../../../packages/sdk/src/connectors/actions.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - A tool says which connector each alias is](task-01-a-tool-describes-each-alias.md) | done | 02 |
| [02 - A check says which account a connector is](task-02-a-check-names-the-account.md) | done | - |
| [03 - The model lists its connectors](task-03-the-model-lists-its-connectors.md) | done | 02 |

## Risks and tradeoffs

- The account label is in every tool definition, so the model and its provider read it.
  Softov accepted it, and an adapter puts nothing secret in it.
- A connector whose check never ran has no account - the line names the title and the adapter.

## Resume state

- **Done so far:** every task, 2026-12-27.
- **Next action:** Softov's live check. See [implemented.md](implemented.md).
- **Open questions:** none.
- **Watch out for:** the refs' state is read live, and a change of account moves the refs, so `onRefs` runs.

## Final verification checklist

- [x] `pnpm build`, `pnpm typecheck` and the related tests pass.
- [x] The full `pnpm test` passes.
- [ ] Softov's live check in [connector-switch-checks.md](../../../pending/connector-switch-checks.md), *Three numbers*.
