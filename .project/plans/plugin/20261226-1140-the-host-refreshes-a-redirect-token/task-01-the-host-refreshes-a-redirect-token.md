---
title: The host refreshes a redirect token
status: done
depends: []
layer: "sdk, docs"
refs:
  - "[code://packages/sdk/test/connectors-redirect-signin.test.ts](../../../../packages/sdk/test/connectors-redirect-signin.test.ts) - the refresh cases, with a fake clock"
---

## Objective

A redirect sign-in keeps its token's expiry, and the host refreshes the token before it expires.

## Files

- `UPDATE: packages/sdk/src/connectors/oauth.ts` - `TokenAnswer`, `exchangeToken` and `refreshToken`.
- `UPDATE: packages/sdk/src/connectors/channel.ts` - `signedIn`, `keepSecrets`, the timers, `refreshNow` and the `refresh` alert.
- `UPDATE: packages/sdk/src/index.ts` - the new exports.
- `UPDATE: packages/sdk/test/connectors-redirect-signin.test.ts` - the refresh cases.
- `UPDATE: docs/plugins/PLUGINS.md` - the alert row and the refresh paragraph.
- `UPDATE: .project/specs/plugin-contract.md` - the refresh scenario.

## Steps

1. Answer `expires_in` beside the values from the token calls.
2. Keep `signedIn` on the record the callback's put writes.
3. Move the secret command's vault write into `keepSecrets`.
4. Set a timer in `openOne` and clear it in `close`.
5. Refresh, write the values, keep the new expiry, and open the connector again.
6. Raise the `refresh` alert on a failure, and try again by `retryAt`.

## Validation

- Run `packages/sdk/test/connectors-redirect-signin.test.ts` for the refresh point, the retry times, the lifetime read and the refresh itself.
- Run the same file for a failed refresh, its alert, its retry, and a sign-in with no lifetime.

## Resume

Done, 2026-12-26.
