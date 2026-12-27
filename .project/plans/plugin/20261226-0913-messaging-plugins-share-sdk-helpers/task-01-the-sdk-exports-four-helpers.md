---
title: The SDK exports four helpers for messaging plugins
status: done
depends: []
layer: sdk
refs:
  - "[code://packages/sdk/src/index.ts](../../../../packages/sdk/src/index.ts) - where the helpers are exported"
  - "[code://packages/sdk/src/types/records.ts](../../../../packages/sdk/src/types/records.ts) - `RecordCollection`, which `seenIds` keeps ids in"
---

## Objective

`@ahpd/sdk` exports `isInside`, `resolveInside`, `resolveInsideAny`, `safeEqual`, `hmacOf`, `verifyHmac`, `seenIds` and `createLimiter`.
The webhook plugin, the WhatsApp plugin and the relay use them in place of their own copies.

## Files

- `CREATE: packages/sdk/src/utils/inside.ts` - a path inside one or more folders, with links followed.
- `CREATE: packages/sdk/src/utils/hmac.ts` - the comparison, the HMAC and the fail-closed check.
- `CREATE: packages/sdk/src/utils/seen.ts` - ids kept in a record collection for a set time.
- `CREATE: packages/sdk/src/usage/limiter.ts` - calls per key over sliding windows of any length.
- `UPDATE: packages/sdk/src/index.ts` - export the helpers and their types.
- `UPDATE: packages/sdk/src/plugins/pluginparts.ts:111-112` - `within` calls `isInside`.
- `UPDATE: packages/sdk/src/access/relay.ts:154` - the proof is compared with `safeEqual`.
- `UPDATE: packages/webhook/src/auth.ts:27-50` - `same` and `mac` call the SDK.
- `UPDATE: packages/whatsapp/src/webhook.ts:1-14` - `verifyMetaSignature` calls `verifyHmac`.
- `CREATE: packages/sdk/test/messaging-helpers.test.ts` - the four helpers.

## Steps

1. Write `isInside` over `relative`, and `resolveInside` that also compares the real paths.
2. Write `resolveInsideAny` for a list of folders, which refuses every path when the list is empty.
3. Write `safeEqual` over the SHA-256 of both sides, and `verifyHmac` that fails closed.
4. Write `seenIds` with `first`, `has` and `sweep`, keyed by a hash of the id.
5. Write `createLimiter` with `take`, `peek` and `reset`, counting a call against every rule or none.
6. Export them from `index.ts`, and switch the three copies to them.

## Validation

- `pnpm test packages/sdk/test/messaging-helpers.test.ts`: paths, links, signatures, ids and limits.
- `pnpm test packages/webhook packages/whatsapp packages/sdk/test/relay`: the users still pass.
- `pnpm typecheck` and `pnpm build`.

## Resume

Done 2026-12-26. A record id is a slug of at most 40 characters, so a seen id is `s` and 39 hex digits.
