---
title: The callback checks the browser, and is always served
status: done
depends: []
layer: "sdk, server, docs"
refs:
  - "[code://packages/sdk/test/connectors-redirect-signin.test.ts](../../../../packages/sdk/test/connectors-redirect-signin.test.ts) - the callback cases"
  - "[code://packages/server/test/plugin-route.test.ts](../../../../packages/server/test/plugin-route.test.ts) - the callback with `routes.allow`"
---

## Objective

The callback goes on only in the starter's own host session or in a browser with none, and the routes port always serves it.

## Files

- `UPDATE: packages/sdk/src/connectors/channel.ts` - the `browserSession` option and its check in `callback`.
- `UPDATE: packages/server/src/commands/authorize.ts` - `browserSessionOver`.
- `UPDATE: packages/server/src/commands/run.ts` - hand the channel `browserSession`, and keep the callback in `allowedRoutes`.
- `UPDATE: packages/server/src/config.ts` - the `routes.allow` comment.
- `CREATE: packages/server/test/browser-session.test.ts` - the bearer as a session.
- `UPDATE: packages/sdk/test/connectors-redirect-signin.test.ts` - the session cases.
- `UPDATE: packages/server/test/plugin-route.test.ts` - the callback with an allow-list.
- `UPDATE: docs/plugins/PLUGINS.md` - the redirect section.
- `UPDATE: .project/specs/plugin-contract.md` - the two scenarios.

## Steps

1. Add `browserSession` to the channel options.
2. Ask it in `callback` after the state checks, and refuse another person's session.
3. Read the bearer through the users directory in `browserSessionOver`.
4. Keep the callback in `allowedRoutes` whatever `routes.allow` says.
5. Write the docs and the spec scenarios.

## Validation

- Run `packages/sdk/test/connectors-redirect-signin.test.ts` for the starter's session, another person's, none, and one whose read fails.
- Run `packages/server/test/browser-session.test.ts` for a verified bearer, an unknown one, none, and no directory.
- Run `packages/server/test/plugin-route.test.ts` for the callback on the routes port with an allow-list that leaves it out.

## Resume

Done, 2026-12-26.
