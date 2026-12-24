---
title: A plugin relays the person it acts for - implemented
date: 2026-12-24
refs:
  - "[code://packages/sdk/src/access/relay.ts](../../../../packages/sdk/src/access/relay.ts) - `createRelayAuthority`, `narrowPrincipal`, HMAC-SHA256 per-call proofs and scoped delegation resolution"
  - "[code://packages/sdk/src/access/delegations.ts](../../../../packages/sdk/src/access/delegations.ts) - `x-ahpd/delegations/list`, `add` and `remove`"
  - "[code://packages/sdk/src/access/users.ts](../../../../packages/sdk/src/access/users.ts) - `users.delegations.json` sibling storage in `fileUsers`"
  - "[code://packages/sdk/src/host/sessionmethods.ts](../../../../packages/sdk/src/host/sessionmethods.ts) - verified `ahpd.delegation` and `ahpd.actsFor` on `createSession`"
  - "[code://packages/sdk/src/kinds/operations.ts](../../../../packages/sdk/src/kinds/operations.ts) - verified `ahpd.delegation` and `ahpd.actsFor` on `x-ahpd/invokeOperation`"
  - "[code://packages/sdk/src/plugins/plugins.ts](../../../../packages/sdk/src/plugins/plugins.ts) - verified `PluginHost.secret` on hosts with users"
  - "[code://packages/sdk/test/plugin-relay-proof.test.ts](../../../../packages/sdk/test/plugin-relay-proof.test.ts) - relay proof and scoped delegation tests"
---

A plugin that acts for an owner on a host with a users directory must now prove it rather than being trusted on its word.
Live user calls into plugin methods, list operations and plugin host tools mint a short-lived HMAC-SHA256 proof bound to `(plugin, user:<id>)`.
Asynchronous work and `root:<host>` owners use `dlg_`-prefixed standing delegations stored in `users.delegations.json`, bound to `(owner, plugin, subject, grants, scope?, agents?, expiresAt?)` and intersected live with the owner's current grants.
`createSession`, `x-ahpd/invokeOperation` and `PluginHost.secret` enforce this check and preserve actor, subject and delegation attribution.

## What was built

- [`code://packages/sdk/src/access/relay.ts`](../../../../packages/sdk/src/access/relay.ts) - ephemeral HMAC-SHA256 per-call proofs (`user:` only, 60s TTL), scoped delegation resolution (`dlg_...` or subject-bound lookup) and live grant intersection (`narrowPrincipal`).
- [`code://packages/sdk/src/access/users.ts`](../../../../packages/sdk/src/access/users.ts) - fail-closed sibling `users.delegations.json` storage (mode `0600`), multiple grants per subject, grant and scope validation, `dlg_` ids and cleanup on user removal.
- [`code://packages/sdk/src/access/delegations.ts`](../../../../packages/sdk/src/access/delegations.ts) - `x-ahpd/delegations/list`, `add` and `remove` by `dlg_` id with self, bounded-admin and root-only checks.
- [`code://packages/sdk/src/host/owners.ts`](../../../../packages/sdk/src/host/owners.ts), [`code://packages/sdk/src/host.ts`](../../../../packages/sdk/src/host.ts) and [`code://packages/sdk/src/host/tooling.ts`](../../../../packages/sdk/src/host/tooling.ts) - host `resolveRelay` and `mintRelayProof`, plus per-call `proof` on plugin `PluginMethod.handle` and plugin `ToolCall`.
- [`code://packages/sdk/src/host/sessionmethods.ts`](../../../../packages/sdk/src/host/sessionmethods.ts) and [`code://packages/sdk/src/host/admission.ts`](../../../../packages/sdk/src/host/admission.ts) - enforced `ahpd.delegation` and `ahpd.actsFor` with subject, agent, scope and live grant checks plus audit lines.
- [`code://packages/sdk/src/kinds/operations.ts`](../../../../packages/sdk/src/kinds/operations.ts), [`code://packages/sdk/src/lists/channel.ts`](../../../../packages/sdk/src/lists/channel.ts) and [`code://packages/sdk/src/lists/processes.ts`](../../../../packages/sdk/src/lists/processes.ts) - verified relayed `x-ahpd/invokeOperation`, live grant intersection, non-escalation of delegations, and `actor`, `subject` and `delegationId` on `OperationCaller` and `ServedProcess`.
- [`code://packages/sdk/src/plugins/plugins.ts`](../../../../packages/sdk/src/plugins/plugins.ts) - enforced `resolveRelay` with `vault:read` on `PluginHost.secret` for `user:` and `team:` secrets on hosts with users, and tagged plugin tools with `by`.
- [`code://packages/bot/src/bottools.ts`](../../../../packages/bot/src/bottools.ts) and [`code://packages/bot/src/plugin.ts`](../../../../packages/bot/src/plugin.ts) - forwarded `ToolCall.proof` in `group_create`.
- [`code://packages/server/src/plugins.ts`](../../../../packages/server/src/plugins.ts) and [`code://packages/server/src/commands/run.ts`](../../../../packages/server/src/commands/run.ts) - wired `resolveRelay`, `mintRelayProof`, `invokeOperation` relay hooks and `delegationMethods`.
- [`code://packages/sdk/test/plugin-relay-proof.test.ts`](../../../../packages/sdk/test/plugin-relay-proof.test.ts) - unit and end-to-end coverage for `dlg_` delegations, live intersection, subject isolation, `ToolCall.proof` and vault enforcement.
- [`code://docs/plugins/PLUGINS.md`](../../../../docs/plugins/PLUGINS.md) and [`code://docs/plugins/BOTS.md`](../../../../docs/plugins/BOTS.md) - documented `ahpd.delegation`, `users.delegations.json`, per-call proofs and verified vault reads.

## Verified

- `plugin-relay-proof.test.ts`, `users.test.ts`, `plugin-session-acts-for.test.ts`, `plugin-session-owner-sees.test.ts`, `session-seats.test.ts`, `automation-runs-in.test.ts`, `session-participant.test.ts`, `list-caller.test.ts`, `vault.test.ts`, `strippable.test.ts` and all `packages/bot/test/` suites passed.
- `scripts/boundary.mjs`, workspace `tsc --noEmit`, package builds (`sdk`, `bot`, `server`) and `vitepress build docs` passed.

## Departures from the plan

- Moved standing delegations from `UserFile.delegations` into sibling `users.delegations.json` with `dlg_` ids, explicit `subject`, `grants`, optional `scope`/`agents`, and live grant intersection, per Softov's review on 2026-12-24.

## Left for later

- Replacing `tool-policy`'s bot-side approver check with a verified relay proof, as chosen on 2026-12-23.
- Optional per-delegation budget and concurrency limits (`PolicyLimit[]`) once enforced across session and model admission.
