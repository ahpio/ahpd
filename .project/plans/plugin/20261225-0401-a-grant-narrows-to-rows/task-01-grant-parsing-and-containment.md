---
title: Grant parsing, validation, and exact containment
status: done
depends: []
layer: "sdk access"
refs:
  - "[code://packages/sdk/src/types/users.ts](../../../../packages/sdk/src/types/users.ts) - `Grant` and `Principal`"
  - "[code://packages/sdk/src/access/users.ts](../../../../packages/sdk/src/access/users.ts) - `grantProblem`, `isGrant`, `holds`, `principalOf`, `mintToken`"
  - "[code://packages/sdk/src/access/relay.ts](../../../../packages/sdk/src/access/relay.ts) - `narrowPrincipal`"
  - "[code://packages/sdk/src/plugins/validate.ts](../../../../packages/sdk/src/plugins/validate.ts) - required-grant plugin validation"
  - "[code://packages/sdk/src/plugins/plugins.ts](../../../../packages/sdk/src/plugins/plugins.ts) - plugin principal construction"
---

## Objective

Grants support `<subject>:<operation>:<pattern>` on pattern-capable subjects with exact segment-aware containment and non-escalation.
Required-grant plugin declarations remain strictly unscoped two-part grants.

## Files

- `UPDATE: packages/sdk/src/types/users.ts:24-120` - document row-scoped `Grant` and add optional `canSome?(grant: Grant): boolean` on `Principal`.
- `UPDATE: packages/sdk/src/access/users.ts:290-405` - add `ParsedGrant`, `parseGrant`, `supportsRowPatterns`, `matchesRowPattern`, `patternContains`, `holdsAny`, `canForRow`, `canSomeFor`, and `isUnscopedGrant`.
- `UPDATE: packages/sdk/src/access/users.ts:1460-1540` - implement `canSome` on `principalOf`.
- `UPDATE: packages/sdk/src/access/users.ts:2125-2145` - validate `given.grants` with `grantProblem` in `mintToken`.
- `UPDATE: packages/sdk/src/access/relay.ts:100-125` - implement `canSome` on `narrowPrincipal`.
- `UPDATE: packages/sdk/src/plugins/plugins.ts:1695-1710` - implement `canSome` on plugin principals.
- `UPDATE: packages/sdk/src/plugins/validate.ts:24,470,533,560,1173,1338` - enforce `isUnscopedGrant` on required-grant plugin declarations.
- `UPDATE: packages/sdk/src/lists/channel.ts:21,456` - enforce `isUnscopedGrant` on `rowOperations` grants.
- `UPDATE: packages/sdk/src/index.ts:157` - export the new grant helpers and `ParsedGrant` type.

## Steps

1. Add `ParsedGrant`, `parseGrant`, `supportsRowPatterns`, `matchesRowPattern`, and `patternContains` in `packages/sdk/src/access/users.ts`.
2. Update `grantProblem` to accept valid `<subject>:<operation>:<pattern>` on pattern-capable subjects and reject unsupported subjects or bad patterns.
3. Add `isUnscopedGrant` and update `plugins/validate.ts` and `lists/channel.ts` so required grants reject patterns.
4. Update `holds` to use structured operation coverage and exact `patternContains`, and add `holdsAny`, `canForRow`, and `canSomeFor`.
5. Validate `given.grants` with `grantProblem` inside `mintToken` before checking `holds`.
6. Wire optional `canSome` on `Principal`, `principalOf`, `narrowPrincipal`, and plugin principals in `plugins.ts`.
7. Export the new grant helpers and `ParsedGrant` from `packages/sdk/src/index.ts`.

## Validation

- Run `npm test --workspace=@ahpd/sdk -- test/users.test.ts test/users-tokens.test.ts` and confirm all tests pass.
- Run `npx tsc -p tsconfig.json --noEmit` and confirm zero errors.

## Resume

Completed structured grant parsing, pattern validation, exact segment-aware `patternContains`, `holds`/`holdsAny`/`canForRow`/`canSomeFor`, `mintToken` grant validation, `canSome` on principals, and unscoped required-grant enforcement.
