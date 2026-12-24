---
title: Build relay proof authority and standing delegations in Users
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/sessions/actsfor.ts](../../../../packages/sdk/src/sessions/actsfor.ts) - `ACTS_FOR_META`"
  - "[code://packages/sdk/src/types/users.ts](../../../../packages/sdk/src/types/users.ts) - `UserFile` and `Users`"
  - "[code://packages/sdk/src/access/users.ts](../../../../packages/sdk/src/access/users.ts) - `fileUsers` live reader and writer"
  - "[code://packages/sdk/src/access/tokens.ts](../../../../packages/sdk/src/access/tokens.ts) - `tokenMethods` access control pattern"
---

## Objective

Create the host's HMAC relay proof authority, add revocable standing delegations to `Users` and `fileUsers`, and serve `x-ahpd/delegations/*` management methods.

## Files

- `UPDATE: packages/sdk/src/sessions/actsfor.ts:1-10` - export `ACTS_FOR_PROOF_META`.
- `CREATE: packages/sdk/src/access/relay.ts` - implement `createRelayAuthority` with HMAC-SHA256 per-call proofs and delegation checks.
- `UPDATE: packages/sdk/src/types/users.ts:480-630` - add `Delegation`, `UserFile.delegations` and optional delegation methods on `Users`.
- `UPDATE: packages/sdk/src/access/users.ts:860-2165` - persist, read live and manage `delegations` in `fileUsers`.
- `CREATE: packages/sdk/src/access/delegations.ts` - implement `delegationMethods` for listing, adding and revoking standing delegations.
- `UPDATE: packages/sdk/src/types/index.ts:1-90` - export `Delegation`.
- `UPDATE: packages/sdk/src/index.ts:50-170` - export `ACTS_FOR_PROOF_META`, `createRelayAuthority`, `RELAY_PROOF_TTL_MS` and `delegationMethods`.

## Steps

1. Add `ACTS_FOR_PROOF_META = 'ahpd.actsForProof'` to `packages/sdk/src/sessions/actsfor.ts`.
2. Create `packages/sdk/src/access/relay.ts` with `createRelayAuthority`, signing `{ p, o, exp }` using `randomBytes(32)` and `timingSafeEqual`.
3. Reject `root:` in `mint` and `verifyProof`, allowing `root:` only via `users.delegates` in `verify`.
4. Add `Delegation` and optional `delegates`, `delegations`, `addDelegation` and `removeDelegation` to `packages/sdk/src/types/users.ts`.
5. Parse, preserve and serve `delegations` live in `fileUsers` inside `packages/sdk/src/access/users.ts`.
6. Create `packages/sdk/src/access/delegations.ts` implementing `x-ahpd/delegations/list`, `add` and `remove` with self, bounded-admin and root-only rules.
7. Export the new types and helpers from `packages/sdk/src/types/index.ts` and `packages/sdk/src/index.ts`.

## Validation

- Run `tsc -p packages/sdk` with zero errors.
- Verify `scripts/boundary.mjs` reports no undeclared imports.

## Resume

Done on 2026-12-24. Built `createRelayAuthority`, standing delegations in `fileUsers` and `x-ahpd/delegations/*`.
