---
title: A connector signs in by redirect
status: done
depends: []
layer: "sdk, server, docs"
refs:
  - "[code://packages/sdk/src/connectors/oauth.ts](../../../../packages/sdk/src/connectors/oauth.ts) - the module this task adds"
  - "[code://packages/sdk/test/connectors-redirect-signin.test.ts](../../../../packages/sdk/test/connectors-redirect-signin.test.ts) - the cases, with a test adapter"
---

## Objective

An adapter declares `signIn` with `flow: 'redirect'`, and a person signs in at the provider and comes back to the host.
The host exchanges the code, keeps the tokens in the vault, and a plugin can refresh them.

## Files

- `CREATE: packages/sdk/src/connectors/oauth.ts` - `authorizeUrl`, `exchangeCode`, `refreshSignIn` and `tokenValues`.
- `CREATE: packages/sdk/test/connectors-redirect-signin.test.ts` - the cases in *Validation*.
- `UPDATE: packages/sdk/src/types/connectors.ts` - `RedirectSignIn`, `RedirectUrlAsked` and `RedirectExchangeAsked`.
- `UPDATE: packages/sdk/src/connectors/channel.ts` - `startRedirect`, `callback`, and the finish that waits for a redirect.
- `UPDATE: packages/sdk/src/connectors/adapters.ts` - the row carries a redirect's `account`.
- `UPDATE: packages/sdk/src/plugins/validate.ts` - `checkRedirectSignIn`.
- `UPDATE: packages/sdk/src/index.ts` - the new exports.
- `UPDATE: packages/server/src/commands/run.ts` - `connectorsCallbackUrl` and the callback among the routes.
- `UPDATE: packages/server/test/plugin-route.test.ts` - the callback on each listener, and the redirect URI.
- `UPDATE: docs/plugins/PLUGINS.md` - the `signIn` bullet, the commands and the redirect section.

## Steps

1. Build the authorization URL and the token requests in `oauth.ts`.
2. Add `RedirectSignIn` to `SignIn`, and check it at registration.
3. Start a redirect: keep the verifier, the redirect URI and the config under a new state.
4. Serve the callback: check the state, exchange the code, and run the put as the starter.
5. Let a finish wait on a redirect as it waits on a device code.
6. Hand out the redirect URI from the daemon, and mount the callback among the routes.

## Validation

- Run `packages/sdk/test/connectors-redirect-signin.test.ts`: its 15 cases cover the flow, each refusal, the refresh and the registration.
- Run `packages/server/test/plugin-route.test.ts`: the callback answers on the daemon port and on `routes.port`.
- `pnpm typecheck`, `pnpm build` and the focused tests pass.

## Resume

Done 2026-12-26. Instagram's adapter is a later plan's.
