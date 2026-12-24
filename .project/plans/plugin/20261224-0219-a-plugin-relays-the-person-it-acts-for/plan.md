---
title: A plugin relays the person it acts for
domain: plugin
status: built
priority: high
created: 2026-12-24
revalidated: 2026-12-24
requires:
  - plans/plugin/20261224-0115-a-list-operation-hands-its-kind-the-caller/plan.md
refs:
  - git://0dbd115cc - last commit holding briefs/a-plugin-relays-the-person-it-acts-for.md
  - "[code://packages/sdk/src/sessions/actsfor.ts](../../../../packages/sdk/src/sessions/actsfor.ts) - `ACTS_FOR_META`"
  - "[code://packages/sdk/src/host/sessionmethods.ts#L1538-L1575](../../../../packages/sdk/src/host/sessionmethods.ts#L1538-L1575) - `createSession` check of `ahpd.actsFor`"
  - "[code://packages/sdk/src/host/owners.ts#L120-L200](../../../../packages/sdk/src/host/owners.ts#L120-L200) - `actingFor` and `actsForChecked`"
  - "[code://packages/sdk/src/kinds/operations.ts#L360-L465](../../../../packages/sdk/src/kinds/operations.ts#L360-L465) - `invokeOperation` and `pluginOperationChannels`"
  - "[code://packages/sdk/src/lists/channel.ts#L547-L605](../../../../packages/sdk/src/lists/channel.ts#L547-L605) - `OperationCaller` construction in `listChannel`"
  - "[code://packages/sdk/src/plugins/plugins.ts#L1945-L1960](../../../../packages/sdk/src/plugins/plugins.ts#L1945-L1960) - `PluginHost.secret` vault read"
  - "[code://packages/sdk/src/access/users.ts#L1210-L1445](../../../../packages/sdk/src/access/users.ts#L1210-L1445) - `fileUsers` and live file reads"
  - "[code://packages/sdk/src/access/tokens.ts#L94-L165](../../../../packages/sdk/src/access/tokens.ts#L94-L165) - `tokenMethods` pattern for self and admin management"
---

## Goal

A plugin that acts for a person must prove it to the host instead of being trusted on its word.
Live relays carry a short-lived host-signed proof bound to the plugin and the person.
Asynchronous work, such as a bot waking later, uses a revocable standing delegation.
`createSession`, `x-ahpd/invokeOperation` and vault reads all enforce this check on a host with a users directory.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `grep -rn "\.secret(\|ACTS_FOR_META" packages/` - found all vault secret reads and `ahpd.actsFor` callers across `sdk`, `bot`, `computer`, `push` and `server`.
- `grep -rn "tokenMethods\|meMethods\|invokeOperation" packages/server/src/ packages/sdk/src/` - found how the daemon wires user-management methods and `invokeOperation`.

### Runtime path

```
user call -> host mints per-call proof (or users.json holds standing delegation) -> plugin sends createSession / invokeOperation / host.secret -> relay.verify -> checked as relayed person, actor = plugin:<name>
```

### Gaps

- `createSession` checks whether the named owner stands, not whether the plugin may act for them.
- `x-ahpd/invokeOperation` does not read `ahpd.actsFor` or carry `actor` and `proof` on `OperationCaller`.
- `PluginHost.secret` trusts any `owner` or `team` passed by a plugin, even on a host with users.
- `Users` and `UserFile` have no standing delegation records or revocation methods.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Support both short-lived per-call proofs for live relays and revocable standing delegations for async work such as bots | Softov, 2026-12-23 | 01 |
| Check relayed calls against the person's grants alone; allow `root:` only via explicit standing delegation; keep un-named plugin sessions as today | Softov, 2026-12-23 | 02 |
| Enforce verified relay proof on `createSession`, `x-ahpd/invokeOperation` and vault `secret`; leave `tool-policy` relay for a follow-up | Softov, 2026-12-23 | 02 |
| Sign per-call proofs with an ephemeral host HMAC-SHA256 key, bound to `(plugin, user:<id>)`, multi-use within a 60s TTL, never minted for `root:` | (defaulted: stateless, unforgeable and portable across future external plugin boundaries) | 01 |
| Store `dlg_`-prefixed standing delegations scoped to `(owner, plugin, subject, grants, scope?, agents?, expiresAt?)` in sibling `users.delegations.json`, intersected live with `owner`'s current grants | Softov, 2026-12-24 | 01 |
| Preserve audit attribution (`actor`, `subject`, `delegationId`, `authorized-by`) across `accessLine`, `OperationCaller` and `ServedProcess`, and never mint an un-narrowed per-call proof from a standing delegation | Softov, 2026-12-24 | 02 |
| Mint per-call `proof` on plugin `PluginMethod.handle`, `OperationCaller` and plugin `ToolCall` (`group_create`) | Softov, 2026-12-24 | 02 |

## Proposed architecture

- **Data flow** - Incoming user calls to a plugin's served method or list operation mint a short-lived HMAC proof bound to `(plugin, user:<id>)`. Standing delegations live in `UserFile.delegations` and are checked live.
- **Enforcement flow** - `createSession`, `x-ahpd/invokeOperation` and `PluginHost.secret` call `relay.verify(plugin, owner, proof)` when the host has a users directory, refusing unverified claims with `-32009` or an error.
- **Layer responsibilities** - `@ahpd/sdk` owns relay authority, delegations and enforcement. `@ahpd/server` wires daemon hooks. `@ahpd/bot` tests declare standing delegations.
- **Source-of-truth files** - [`code://packages/sdk/src/access/relay.ts`](../../../../packages/sdk/src/access/relay.ts), [`code://packages/sdk/src/access/delegations.ts`](../../../../packages/sdk/src/access/delegations.ts), [`code://packages/sdk/src/access/users.ts`](../../../../packages/sdk/src/access/users.ts), [`code://packages/sdk/src/host/sessionmethods.ts`](../../../../packages/sdk/src/host/sessionmethods.ts), [`code://packages/sdk/src/kinds/operations.ts`](../../../../packages/sdk/src/kinds/operations.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - relay-authority-and-delegations](task-01-relay-authority-and-delegations.md) | done | - |
| [02 - enforce-relay-on-sessions-ops-vault](task-02-enforce-relay-on-sessions-ops-vault.md) | done | 01 |
| [03 - server-wiring-tests-and-docs](task-03-server-wiring-tests-and-docs.md) | done | 02 |

## Risks and tradeoffs

- Existing tests using `ACTS_FOR_META` with mock `Users` fail once enforcement turns on - those fixtures declare `delegates` explicitly, while new tests verify refusal without it.
- Ephemeral per-host HMAC keys invalidate in-flight per-call proofs on restart - acceptable because per-call proofs live for 60s, while async work uses persisted standing delegations.

## Resume state

- **Done so far:** all three tasks, on 2026-12-24. [implemented.md](implemented.md) holds the checks.
- **Next action:** PR review and merge.
- **Open questions:** none.
- **Watch out for:** never expose `mintRelayProof` on `PluginHost`, never mint a per-call proof for `root:`, and keep `OperationCaller` frozen and narrowed.

## Final verification checklist

- [x] Unverified `ahpd.actsFor` on `createSession`, `x-ahpd/invokeOperation` and `host.secret` is refused on a host with users.
- [x] Per-call proofs work for `user:<id>` and are rejected for wrong plugin, wrong user, tampering, expiry or `root:`.
- [x] Standing delegations work for `user:<id>` and `root:<host>` and take effect immediately on add and revoke.
- [x] `scripts/boundary.mjs`, workspace typecheck, unit tests and package builds pass.
