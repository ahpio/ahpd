---
title: Wire daemon relay hooks, update existing tests, add relay tests and docs
status: done
depends:
  - task-02-enforce-relay-on-sessions-ops-vault.md
layer: "sdk | server | bot | docs"
refs:
  - "[code://packages/server/src/plugins.ts](../../../../packages/server/src/plugins.ts) - plugin loader host options"
  - "[code://packages/server/src/commands/run.ts](../../../../packages/server/src/commands/run.ts) - daemon wiring of `invokeOperation`, `pluginHost` and user methods"
  - "[code://packages/sdk/test/plugin-session-acts-for.test.ts](../../../../packages/sdk/test/plugin-session-acts-for.test.ts) - existing `ahpd.actsFor` tests"
  - "[code://docs/plugins/PLUGINS.md](../../../../docs/plugins/PLUGINS.md) - plugin docs for `actsFor`, `secret` and `invoke`"
---

## Objective

Wire `verifyRelay`, `mintRelayProof` and `delegationMethods` in `@ahpd/server`, update existing `ACTS_FOR_META` test fixtures to declare standing delegations, add thorough relay proof tests, and update docs.

## Files

- `UPDATE: packages/server/src/plugins.ts:1045-2040` - forward `verifyRelay` into `pluginHost`.
- `UPDATE: packages/server/src/commands/run.ts:985-1910` - wire `verifyRelay`, `mintRelayProof`, `operationCommand` relay hooks and `delegationMethods`.
- `UPDATE: packages/sdk/test/plugin-session-acts-for.test.ts:45-215` - add standing delegations to the fixture directory and verify refusal without proof.
- `UPDATE: packages/sdk/test/plugin-session-owner-sees.test.ts:1-65` - declare standing delegation in the fixture directory.
- `UPDATE: packages/sdk/test/session-seats.test.ts:1-95` - declare standing delegation in the fixture directory.
- `UPDATE: packages/sdk/test/automation-runs-in.test.ts:1-210` - declare standing delegation in the fixture directory.
- `UPDATE: packages/sdk/test/session-participant.test.ts:1-125` - declare standing delegation in the fixture directory.
- `UPDATE: packages/bot/test/bot-seats.test.ts:35-55` - declare standing delegation in the bot fixture directory.
- `CREATE: packages/sdk/test/plugin-relay-proof.test.ts` - test per-call proofs, standing delegations, revocation, `root:` rules, `createSession`, `invokeOperation`, `host.secret` and `delegationMethods`.
- `UPDATE: docs/plugins/PLUGINS.md:940-1410` - document relay proofs, standing delegations and verified vault reads.

## Steps

1. Forward `verifyRelay` in `packages/server/src/plugins.ts` and bind `verifyRelay`, `mintRelayProof`, `invokeOperation` relay and `delegationMethods` in `packages/server/src/commands/run.ts`.
2. Update existing `ACTS_FOR_META` and bot test fixtures to declare standing delegations for the plugins they exercise.
3. Create `packages/sdk/test/plugin-relay-proof.test.ts` covering per-call proofs, standing delegations, expiry, tampering, cross-plugin rejection, `root:` delegation, `createSession`, `invokeOperation`, `host.secret` and `x-ahpd/delegations/*`.
4. Update `docs/plugins/PLUGINS.md` and `docs/plugins/BOTS.md` for relay proofs and standing delegations.
5. Run boundary check, workspace typecheck, unit tests across `sdk`, `bot`, `server`, `messaging`, `flow`, package builds and docs build.

## Validation

- Run `node scripts/boundary.mjs` and `tsc -p tsconfig.json --noEmit`.
- Run `plugin-relay-proof.test.ts`, all `acts-for`/`session`/`list`/`vault` SDK tests, `packages/bot/test/` and `vitepress build docs`.

## Resume

Done on 2026-12-24. Wired server hooks, updated existing test fixtures, added `plugin-relay-proof.test.ts` and updated docs.
