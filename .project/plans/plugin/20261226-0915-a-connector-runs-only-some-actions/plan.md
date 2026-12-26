---
title: A connector runs only the actions its adapter says it can
domain: plugin
status: built
priority: high
created: 2026-12-26
revalidated: 2026-12-26
changes:
  - specs/host-tools.md
refs:
  - "[code://.project/briefs/an-instagram-connector.md](../../../briefs/an-instagram-connector.md) - *Changes to ahpd*, the row for per-connector actions"
  - "[code://packages/sdk/src/types/connectors.ts#L535](../../../../packages/sdk/src/types/connectors.ts#L535) - `Adapter.actions`"
  - "[code://packages/sdk/src/connectors/channel.ts#L850](../../../../packages/sdk/src/connectors/channel.ts#L850) - `supports`, read from the open connector"
  - "[code://packages/sdk/src/connectors/actions.ts#L88](../../../../packages/sdk/src/connectors/actions.ts#L88) - `aliasesFor`, narrowed by `supports`"
  - "[code://packages/sdk/src/types/host.ts#L497](../../../../packages/sdk/src/types/host.ts#L497) - `HostOptions.connectors.supports`"
---

## Goal

An adapter whose connectors differ can say which actions one connector runs.
A session or a `/mcp` caller sees a tool only where a connector runs it, so no model sees a tool that cannot work.
An adapter that says nothing works as before.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `rg "aliasesFor|isEnabledForSession" packages/sdk/src/connectors` - a session's tool is offered by the aliases of its adapter, read at each list and each call.
- `rg "models\?\(connector" packages/sdk/src` - `models` is the sibling member handed the open connector.

### Runtime path

```
Adapter.actions(connector) -> channel.supports(id, action) -> aliasesFor | sessionless ids -> offered tool and choices -> channel.run refuses the rest
```

### Gaps

- Every connector of an adapter ran every action of it.

## Answers

| What | Source | Task |
| --- | --- | --- |
| An optional `Adapter.actions?(connector)`, so a tool is offered only where a bound connector supports the action; an adapter without it behaves as today | Softov, 2026-12-26, the Instagram brief's *Changes to ahpd* | 01 |
| `actions` answers at once, from what the connector holds | (defaulted: the host reads it at each tool list, which cannot wait on a network call) | 01 |
| An answer of nothing, or one that throws, offers every action, and a throw is said in the host log | (defaulted: a broken answer should not hide a tool that worked before) | 01 |
| A connector that is not open counts as running every action, so the channel's `run` gives the reason | (defaulted: the reason a call fails is the run's to say) | 01 |
| The channel's `run` refuses an action the answer does not name | (defaulted: a model could still name an alias it was not offered) | 01 |

## Proposed architecture

- **Data flow** - the channel reads `actions` from the open connector in `supports`, and the host hands `supports` to both tool builders.
- **Layer responsibilities** - `packages/sdk`: the member, `supports`, the narrowing and the refusal · `packages/server`: hands `supports` to the host.
- **Source-of-truth files** - [`code://packages/sdk/src/connectors/channel.ts`](../../../../packages/sdk/src/connectors/channel.ts), [`code://packages/sdk/src/connectors/actions.ts`](../../../../packages/sdk/src/connectors/actions.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - The member, the narrowing and the refusal](task-01-the-member-narrowing-and-refusal.md) | done | - |

## Risks and tradeoffs

- `actions` runs at every tool list, so an adapter keeps it cheap.

## Resume state

- **Done so far:** task 01, 2026-12-26. See [implemented.md](implemented.md).
- **Next action:** none.
- **Watch out for:** `actions` reads the connector `open` got, so it sees each secret read back.

## Final verification checklist

- [x] `packages/sdk/test/connector-own-actions.test.ts` passes.
- [x] `pnpm typecheck` and `pnpm build` pass.
