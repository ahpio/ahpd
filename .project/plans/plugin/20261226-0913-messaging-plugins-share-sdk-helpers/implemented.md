---
title: Messaging plugins share four helpers from the SDK - implemented
date: 2026-12-26
refs:
  - git://feat/instagram-plugins
  - "[code://packages/sdk/src/utils/inside.ts](../../../../packages/sdk/src/utils/inside.ts)"
---

Four SDK helpers serve every messaging plugin.
They keep a model's path inside a folder, check a signature, drop a repeated event and count calls against a vendor's limit.

## What was built

- [`code://packages/sdk/src/utils/inside.ts`](../../../../packages/sdk/src/utils/inside.ts) - `isInside`, `resolveInside`, `resolveInsideAny`.
- [`code://packages/sdk/src/utils/hmac.ts`](../../../../packages/sdk/src/utils/hmac.ts) - `safeEqual`, `hmacOf`, `verifyHmac`.
- [`code://packages/sdk/src/utils/seen.ts`](../../../../packages/sdk/src/utils/seen.ts) - `seenIds`.
- [`code://packages/sdk/src/usage/limiter.ts`](../../../../packages/sdk/src/usage/limiter.ts) - `createLimiter`.

## Verified

- `packages/sdk/test/messaging-helpers.test.ts`, 13 tests.
- The tests of `@ahpd/webhook`, `@ahpd/whatsapp` and the relay, 132 tests, on the helpers.

## Departures from the plan

- none.

## Left for later

- `@ahpd/messaging` on `seenIds` - see [deferred.md](deferred.md).
