---
title: Effects become the tool's hints and a default ask
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/connectors/actions.ts#L131](../../../../packages/sdk/src/connectors/actions.ts#L131) - `hintsOf`"
  - "[code://packages/sdk/src/host/spawn.ts#L802-L807](../../../../packages/sdk/src/host/spawn.ts#L802-L807) - the ask in `toolReady`"
---

## Objective

An action's `effect` sets its tool's hints and `effects`, a destructive action asks every time by default, and the audit record says the effect.

## Files

- `UPDATE: packages/sdk/src/types/connectors.ts` - `ActionEffect`, `ACTION_EFFECTS` and `Capability.effect`.
- `UPDATE: packages/sdk/src/plugins/validate.ts` - refuse a bad effect, and an effect on a capability that is not an action.
- `UPDATE: packages/sdk/src/connectors/actions.ts` - `hintsOf`, used by the session's tools and the `/mcp` tools.
- `UPDATE: packages/sdk/src/host/permissions.ts` - `asksByEffect`.
- `UPDATE: packages/sdk/src/host/spawn.ts` - a question about a destructive action tool is managed.
- `UPDATE: packages/sdk/src/connectors/channel.ts` - the record carries the effect.
- `UPDATE: docs/plugins/PLUGINS.md` - the effects table in *An action offered as a tool*.

## Steps

1. Add the effect type and the field.
2. Check the field when an adapter registers.
3. Build the hints and `effects` from the field in both tool builders.
4. Mark a question about a destructive action tool managed unless the operator names it `true`.
5. Keep the effect in the audit record.

## Validation

- `packages/sdk/test/action-effects.test.ts` - the hints, the registration, `asksByEffect`, and a session's question.
- `packages/sdk/test/audit.test.ts` - the record's effect.

## Resume

Done, 2026-12-26.
