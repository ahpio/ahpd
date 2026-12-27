---
title: The redirect callback checks the browser, and is always served
domain: plugin
status: built
priority: high
created: 2026-12-26
revalidated: 2026-12-26
requires:
  - plans/plugin/20261226-0954-a-connector-signs-in-by-redirect/plan.md
changes:
  - specs/plugin-contract.md
refs:
  - "[code://packages/sdk/src/connectors/channel.ts#L1486-L1530](../../../../packages/sdk/src/connectors/channel.ts#L1486-L1530) - `callback`, which now asks whose host session the browser carries"
  - "[code://packages/sdk/src/connectors/channel.ts#L221-L230](../../../../packages/sdk/src/connectors/channel.ts#L221-L230) - the `browserSession` option"
  - "[code://packages/server/src/commands/authorize.ts#L96-L120](../../../../packages/server/src/commands/authorize.ts#L96-L120) - `browserSessionOver`, the bearer the HTTP API reads, as a session"
  - "[code://packages/server/src/commands/run.ts#L2325-L2345](../../../../packages/server/src/commands/run.ts#L2325-L2345) - `allowedRoutes`, which keeps the host's callback"
  - "[code://packages/server/src/config.ts#L40-L46](../../../../packages/server/src/config.ts#L40-L46) - `routes.allow`"
---

## Goal

A redirect sign-in that comes back to a browser signed in to this host as another person is refused.
A browser with no host session still signs in with the state alone, as an app that opens the system browser needs.
An operator who lists `routes.allow` does not have to name the host's callback.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `rg -i "cookie" packages/sdk/src packages/server/src` - the host sets and reads no cookie.
- `rg -i "localStorage|Bearer" ../ahpw/src/lib/api.ts` - ahpw keeps its token in `localStorage` and sends it as `Authorization: Bearer`.
- `rg -n "authorizeOverHttp|bearer" packages/server/src/commands/authorize.ts` - the HTTP API reads the bearer and asks the users directory.

### Runtime path

```
browser -> GET /plugins/connectors/callback -> callback: state checks -> browserSession(request) -> same owner as the starter? -> exchange
                                                                                                  -> other person: 403, sign-in ends
                                                                                                  -> no session: state alone
```

### Gaps

- Not found: a cookie or other browser session on the HTTP listener - searched `cookie`, `set-cookie` in `packages/sdk/src` and `packages/server/src`.

## Answers

| What | Source | Task |
| --- | --- | --- |
| The callback requires the starter's own browser session with the host when the browser has one | Softov, 2026-12-26: "Redirect sign-in callback requires the starter's own browser session with the host WHEN one exists in that browser" | 01 |
| A browser with no host session falls back to the single-use, ten-minute state bound to the starter | Softov, 2026-12-26: "If the browser has no host session (e.g. ahp-desk or a mobile app opened the system browser), fall back to today's check" | 01 |
| A browser with a host session of a different person is refused | Softov, 2026-12-26: "If the browser has a host session for a DIFFERENT person, refuse" | 01 |
| The callback is always served, even when `routes.allow` leaves out `connectors` | Softov, 2026-12-26: "The callback is always served even when `routes.allow` leaves out `connectors` (it only accepts states the host issued)" | 01 |
| The host session a request carries is an `Authorization: Bearer` credential the users directory verifies, since the host keeps no cookie | (defaulted: the one credential the HTTP listener reads; a cookie session would be a new door) | 01 |
| A refusal ends the sign-in unexchanged, and its page names nobody | (defaulted: a state in another person's browser was carried there) | 01 |
| A session that cannot be read answers `500` and keeps the state | (defaulted: closed rather than open, and the starter may try again) | 01 |
| The deployment's own token, a plugin and a team key are no person's session | (defaulted: only a person signs in to a browser) | 01 |
| The host sets no cookie, and a browser with no host session rests on the state | Softov, 2026-12-27: "leave as it is. note on decision for now." See [the decision](../../../decisions/the-host-sets-no-cookie-for-a-redirect-sign-in.md) | - |

## Proposed architecture

- **Data flow** - the daemon hands the channel `browserSession`, which reads the request's bearer through the users directory and answers `user:<id>`. The callback compares it with the starter's owner.
- **State flow** - a refusal ends the started sign-in, as a provider `error` does.
- **Layer responsibilities** - sdk: the option and the check in `callback` · server: `browserSessionOver` and `allowedRoutes`.
- **Source-of-truth files** - [`code://packages/sdk/src/connectors/channel.ts`](../../../../packages/sdk/src/connectors/channel.ts), [`code://packages/server/src/commands/authorize.ts`](../../../../packages/server/src/commands/authorize.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - The callback checks the browser](task-01-the-callback-checks-the-browser.md) | done | - |

## Risks and tradeoffs

- A browser that follows the provider's redirect sends no `Authorization` header, and ahpw keeps its token in `localStorage`. So today every browser falls back to the state. The check engages once a client or a later host session presents a credential at the callback.
- A cookie session for browsers would be a new way in to the host, so it is not built here.

## Resume state

- **Done so far:** task 01, 2026-12-26. See [implemented.md](implemented.md).
- **Next action:** none.
- **Open questions:** none. The cookie question is answered by [the decision](../../../decisions/the-host-sets-no-cookie-for-a-redirect-sign-in.md).
- **Watch out for:** `browserSession` answers an owner, and the callback compares it with the starter's owner, not with the reader's id.

## Final verification checklist

- [x] `pnpm vitest run packages/sdk/test/connectors-redirect-signin.test.ts` passes.
- [x] `pnpm vitest run packages/server/test/browser-session.test.ts packages/server/test/plugin-route.test.ts` passes.
- [x] `pnpm typecheck` and `pnpm build` pass.
