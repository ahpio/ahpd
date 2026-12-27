---
title: A connector reaches its account through Unified Login
status: done
depends: [task-04-facebook-login-extras.md]
layer: instagram
refs:
  - "[code://.project/research/instagram-platform-capabilities.md](../../../research/instagram-platform-capabilities.md) - *Unified Login* and *Verified live on 2026-12-26*"
  - "[code://packages/instagram/src/plugin.ts](../../../../packages/instagram/src/plugin.ts) - the check, the setup errors and `subscribed_apps`"
  - "[code://packages/instagram/src/types.ts](../../../../packages/instagram/src/types.ts) - `loginOf`, which keeps a saved connector with no `login` on Instagram Login"
---

## Objective

A connector with `login: unified` calls `graph.facebook.com` with a system user token and no Page.
The check finds the account, and names the mistake when a token, an app or a Page does not fit the setup.

## Files

- `UPDATE: packages/instagram/src/types.ts` - `unified` in `InstagramLogin`, `LOGIN_TITLES` and `loginOf`.
- `UPDATE: packages/instagram/src/graph.ts` - every setup but Instagram Login calls `graph.facebook.com`.
- `UPDATE: packages/instagram/src/adapter.ts` - the form defaults to `unified`, `ALL_SETUPS` on each core action, and setup titles in `unsupported`.
- `UPDATE: packages/instagram/src/driver.ts` - a send on Unified Login goes to `{ig-id}/messages`.
- `UPDATE: packages/instagram/src/plugin.ts` - the Unified Login check, the setup errors and the subscription on the account id.
- `UPDATE: packages/instagram/src/extras.ts` - ice breakers on `{ig-id}/messenger_profile`; the Facebook Login extras stay off Unified Login.
- `UPDATE: packages/instagram/src/publisher.ts` - publishing on every setup.
- `UPDATE: packages/instagram/test/instagram.test.ts` - Unified Login and the setup errors against the fake Graph API.
- `UPDATE: packages/instagram/README.md` - the setups table, a Unified Login connector and where its token comes from.

## Steps

1. Add `unified` to `InstagramLogin`, and read a stored `login` through `loginOf`.
2. Find the account with `me/assigned_instagram_accounts?fields=id,username` when `accountId` is empty.
3. Refuse the check when the token reaches several accounts, and list their usernames.
4. Refuse the check when the token reaches no account, and say where to add one.
5. Send, list conversations, publish and subscribe on the account id, on `graph.facebook.com`.
6. Skip the token exchange, the refresh and `token_expiring` on Unified Login.
7. Refuse a token of the wrong side by its first letters, before any call.
8. Read `app?fields=id,name`, and refuse a token of another app than `appId`.
9. On Facebook Login with no `pageId`, name the Pages that `me/accounts` answers, or say there is none.
10. Make `unified` the form's default, and keep a saved connector with no `login` on Instagram Login.

## Validation

- `packages/instagram/test/instagram.test.ts`, *Unified Login*: the account found, several and none, the paths, no refresh, the actions, the webhook, the defaults.
- `packages/instagram/test/instagram.test.ts`, *a check of the wrong setup*: the token sides, the app id and the Page.
- `pnpm test packages/instagram`, `pnpm typecheck` and `pnpm build` pass.

## Resume

Done 2026-12-26. The choices:

- The form's `default` is `unified`. The host fills no default into a stored config, so it only sets what a new form shows. A config with no `login` is read by `loginOf` as `instagram`, as before.
- The Facebook Login extras stay off Unified Login: Meta documents none of them there. They wait in [deferred.md](deferred.md) and [the pending checks](../../../pending/instagram-connector-checks.md).
- A local video on Unified Login is served from `publicUrl`, as on Instagram Login, since the resumable upload is documented for Facebook Login only.
- Ice breakers go to `{ig-id}/messenger_profile`, because `me` is the system user on Unified Login.
- The subscription asks only for the fields a live `subscribed_apps` read listed, so no unknown field fails the call.
- The app check runs on Unified Login and Facebook Login only, when `appId` is set. A failed `app` call does not stop the check, except an invalid token.
