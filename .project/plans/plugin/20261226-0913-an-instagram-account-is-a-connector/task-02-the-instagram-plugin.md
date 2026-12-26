---
title: The Instagram plugin connects an account, its messages, comments and insights
status: done
depends: [task-01-whatsapp-checks-each-connector.md]
layer: instagram
refs:
  - "[code://packages/whatsapp/src/plugin.ts](../../../../packages/whatsapp/src/plugin.ts) - the plugin's shape"
  - "[code://packages/tunnel-devtunnel/src/plugin.ts#L125-L173](../../../../packages/tunnel-devtunnel/src/plugin.ts#L125-L173) - the write-back of a refreshed token"
---

## Objective

`@ahpd/instagram` registers the `instagram` adapter, the route `/plugins/instagram`, the messaging driver and the `instagram` trigger type.
A connector serves one account on Instagram Login or Facebook Login, with a pasted token that the plugin refreshes.

## Files

- `CREATE: packages/instagram/package.json` - the package, its manifest and its contracts.
- `CREATE: packages/instagram/src/graph.ts` - the Graph client for both hosts, its errors, its limiter and its retries.
- `CREATE: packages/instagram/src/adapter.ts` - the form, `open`, `check`, `run` and the actions.
- `CREATE: packages/instagram/src/webhook.ts` - the handshake, the signature and the parser.
- `CREATE: packages/instagram/src/driver.ts` - the `messaging.platform` driver.
- `CREATE: packages/instagram/src/plugin.ts` - the wiring, the token refresh and the trigger type.
- `CREATE: packages/instagram/src/views.ts` - the webhook activity view, copied from WhatsApp.
- `CREATE: packages/server/icons/instagram.svg` - the `mark:instagram` icon.
- `CREATE: packages/instagram/test/instagram.test.ts` - the brief's unit tests, with a fake Graph API.
- `UPDATE: package.json` - the build script.
- `UPDATE: tsconfig.json` - the path of `@ahpd/instagram`.
- `UPDATE: .github/workflows/release.yml` - the published packages.
- `UPDATE: CLAUDE.md` - the package list.
- `UPDATE: README.md` - the plugin list.
- `CREATE: docs/plugins/instagram.md` - the docs page.
- `UPDATE: docs/.vitepress/config.mts` - the sidebar.

## Steps

1. Copy the Meta handshake, the signature check and the Graph request from WhatsApp, on the SDK helpers.
2. Map Meta's errors to the brief's codes, and retry a failed `GET` twice.
3. Read `X-Business-Use-Case-Usage`, and wait when it passes 80 percent.
4. Write the form of the brief, and refuse a connector whose account another connector serves.
5. Refresh an Instagram Login token between 24 hours and 50 days old, and write it back.
6. Subscribe the account with `subscribed_apps` on open.
7. Check each delivery with the secrets of its account's connectors, and drop a repeated event.
8. Send messages and echoes to messaging, and comments and mentions to the `instagram` trigger.
9. Declare the driver's window, choices and media, and send quick replies.
10. Write the messaging, comment, mention, media, story and insight actions, each answering lists as `{ items, next }`.

## Validation

- `pnpm test packages/instagram`.
- `pnpm typecheck` and `pnpm build`.

## Resume

Done 2026-12-26, with these choices:

- A second connector for an account another one serves fails its check, and webhooks go to the first.
- The check offers a pasted Instagram Login token to the exchange once. A token the exchange refuses is taken as long-lived already.
- The plugin looks at the token on open and every 6 hours, and refreshes it once it is a day old.
- A delivery from Meta's inbox in `standby` is not ingested: the chat is held until the inbox passes it back to this app.
- On Instagram Login, a comment that names `@<username>` fires `mention` instead of `comment`.
- A live comment fires `live_comment` now; its tools wait for task 04.
- The origin Meta fetches served media from is learned only from a signed delivery, so a forged header cannot move it.
- The live checks wait in [the pending checks](../../../pending/instagram-connector-checks.md).
