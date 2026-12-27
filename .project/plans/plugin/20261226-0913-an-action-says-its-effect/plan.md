---
title: An action says whether it reads, writes or destroys
domain: plugin
status: built
priority: high
created: 2026-12-26
revalidated: 2026-12-26
requires:
  - plans/plugin/20261226-0912-the-host-keeps-an-audit-of-action-calls/plan.md
changes:
  - specs/host-tools.md
  - specs/audit.md
refs:
  - git://64aee3813 - the Instagram connector brief, .project/briefs/an-instagram-connector.md: *Changes to ahpd*, the row for action effects
  - "[code://packages/sdk/src/types/connectors.ts#L70](../../../../packages/sdk/src/types/connectors.ts#L70) - `Capability.effect`"
  - "[code://packages/sdk/src/connectors/actions.ts#L131](../../../../packages/sdk/src/connectors/actions.ts#L131) - `hintsOf`, the hints and `effects` of each effect"
  - "[code://packages/sdk/src/host/permissions.ts#L80](../../../../packages/sdk/src/host/permissions.ts#L80) - `asksByEffect`, the default ask of a destructive tool"
  - "[code://packages/sdk/src/host/spawn.ts#L802-L807](../../../../packages/sdk/src/host/spawn.ts#L802-L807) - `toolReady` reads it beside `eligibleForAutoApproval`"
  - "[code://packages/sdk/src/plugins/validate.ts#L978](../../../../packages/sdk/src/plugins/validate.ts#L978) - an effect is checked when the adapter registers"
  - "[code://packages/sdk/src/types/agent.ts#L115-L124](../../../../packages/sdk/src/types/agent.ts#L115-L124) - `ToolEffects`, which pi reads to ask"
---

## Goal

An adapter says, for each action, whether it reads, writes or destroys.
A client and a backend see it in the tool's hints, and a destructive action asks a person every time unless the operator allows it.
An action that says nothing works as it did before.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `rg "readOnlyHint: false" packages/sdk/src/connectors` - every action tool said `readOnlyHint: false` and nothing else.
- `rg "effects\?\.destructive|destructive ===" packages` - pi asks on `effects.destructive`. The other backends ask the host, whose `toolReady` reads `eligibleForAutoApproval`.

### Runtime path

```
Capability.effect -> hintsOf -> tool annotations and effects -> toolReady -> asksByEffect -> a managed question
```

### Gaps

- A `Capability` had no field for what an action does.

## Answers

| What | Source | Task |
| --- | --- | --- |
| An action may say `effect: 'read' \| 'write' \| 'destructive'`, and a missing one behaves as today | Softov, 2026-12-26, the Instagram brief's *Changes to ahpd* | 01 |
| A destructive action asks by default, as a tool `eligibleForAutoApproval` sets `false` does: Allow Once and Skip, which Allow All does not answer | (defaulted: the existing ask-every-time machinery, which a backend already honours) | 01 |
| The operator lets a destructive action run as any tool with `eligibleForAutoApproval` naming it `true`, or `host/*` `true` | (defaulted: the operator's existing key, read the way `asksForTool` reads it); Softov, 2026-12-27, asked who may let a destructive action run without asking: "root for now, maybe admin in a future" | 01 |
| Only action tools ask by effect; the shell tools keep what their own `effects` mean | (defaulted: the shell tools already say `destructive` and a change to them is out of scope) | 01 |
| An effect on a capability that is not an action, or another word, is refused at registration | (defaulted: a typo should not pass as "write") | 01 |
| The audit record carries the action's effect | the audit plan's record fields | 01 |

## Proposed architecture

- **Data flow** - `hintsOf` turns the effect into `annotations` and `effects` for the session's tool and the `/mcp` tool.
- **Event flow** - `toolReady` marks a question about a destructive action tool managed, unless `asksByEffect` finds the operator's `true`.
- **Layer responsibilities** - `packages/sdk`: the field, the hints, the ask and the record.
- **Source-of-truth files** - [`code://packages/sdk/src/connectors/actions.ts`](../../../../packages/sdk/src/connectors/actions.ts), [`code://packages/sdk/src/host/permissions.ts`](../../../../packages/sdk/src/host/permissions.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - Effects become hints and a default ask](task-01-effects-become-hints-and-an-ask.md) | done | - |

## Risks and tradeoffs

- A destructive action asks only where the backend asks the host about the call. A backend in a mode that asks about nothing runs it, as it runs a tool `eligibleForAutoApproval` sets `false`.
- A call with no session does not ask. *Asking on every path* is its own plan.

## Resume state

- **Done so far:** task 01, 2026-12-26. See [implemented.md](implemented.md).
- **Next action:** none.
- **Watch out for:** the shell tools say `effects.destructive` too, so `toolReady` must keep reading the action tools alone.

## Final verification checklist

- [x] `packages/sdk/test/action-effects.test.ts` passes.
- [x] `pnpm typecheck` and `pnpm build` pass.
