---
title: The host refreshes a redirect sign-in's token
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
  - "[code://packages/sdk/src/connectors/oauth.ts#L132-L170](../../../../packages/sdk/src/connectors/oauth.ts#L132-L170) - `exchangeToken` and `refreshToken`, which answer `expires_in` beside the values"
  - "[code://packages/sdk/src/connectors/channel.ts#L160-L212](../../../../packages/sdk/src/connectors/channel.ts#L160-L212) - `SignedIn`, `refreshPoint` and `retryAt`"
  - "[code://packages/sdk/src/connectors/channel.ts#L1885-L2030](../../../../packages/sdk/src/connectors/channel.ts#L1885-L2030) - `keepSecrets`, the write the secret command shares, and the refresh timers"
  - "[code://packages/sdk/src/plugins/alerts.ts](../../../../packages/sdk/src/plugins/alerts.ts) - the alert list a connector row carries"
---

## Goal

A connector made by a redirect sign-in keeps working past its token's lifetime, with no plugin code and no person signing in again.
The host refreshes the token before it expires, and says so on the connector when it cannot.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `rg -n "refreshSignIn" packages` - no plugin calls it; the Instagram plugin refreshes its pasted token through its own code.
- `rg -n "x-ahpd/connectors/secret|secretCall" packages/sdk/src/connectors/channel.ts` - the secret command's vault write, which the refresh now shares.
- `rg -n "raiseCall|alertsOf" packages/sdk/src/connectors/channel.ts` - a connector alert is kept by its `ref`.

### Runtime path

```
callback -> exchangeToken -> expires_in -> record.signedIn -> openOne -> scheduleRefresh -> timer
timer -> refreshNow -> refreshToken -> keepSecrets -> record.signedIn -> openOne (new token) -> check
      -> failure -> `refresh` alert, problem line, retryAt
```

### Gaps

- The exchange dropped `expires_in`, so nothing knew when a token expired.

## Answers

| What | Source | Task |
| --- | --- | --- |
| The host refreshes a redirect sign-in's token itself, as a common mechanism | Softov, 2026-12-26: "The host refreshes redirect sign-in tokens itself (a common mechanism)" | 01 |
| It refreshes connectors whose adapter uses `flow: 'redirect'` and a refresh field | Softov, 2026-12-26 | 01 |
| The expiry comes from the token answer's `expires_in`, and is kept | Softov, 2026-12-26: "store/track expiry from the token response's expires_in" | 01 |
| The refresh runs at the later of 80% of the lifetime gone and a day before the expiry | Softov, 2026-12-26: "e.g. when 80% of the lifetime has passed or within a day of expiry" | 01 |
| The values are written through the same path as `x-ahpd/connectors/secret` | Softov, 2026-12-26 | 01 |
| A failure raises the connector alert, and no log carries a secret | Softov, 2026-12-26 | 01 |
| Plugins with pasted tokens, such as Instagram, keep their own refresh | Softov, 2026-12-26: "don't change packages/instagram" | 01 |
| The expiry is `signedIn: { at, expires }` on the connector's record, so a restart refreshes on time | (defaulted: the record is what survives a restart, and its config is the adapter's schema) | 01 |
| The connector is opened again after a refresh, since its adapter holds the old token | (defaulted: the secret command skips it because the plugin holds the value; here the host does) | 01 |
| The alert's `ref` is `refresh`, at `warning` | (defaulted: one ref per kind of problem, as `call` is) | 01 |
| A failed refresh tries again in fifteen minutes or halfway to the expiry, then hourly until a day past it | (defaulted: a refresh token often outlives its access token, and the tries stop) | 01 |
| An adapter's own `exchange` or `refresh` may answer `expires_in` beside the fields | (defaulted: it is the one place such an adapter can say a lifetime) | 01 |
| An answer with no `expires_in` ends the host's refreshes, and a pasted put writes no `signedIn` | (defaulted: no lifetime is nothing to time) | 01 |

## Proposed architecture

- **Data flow** - the callback keeps `expires_in` as `signedIn`. A timer per open connector runs `refreshToken` and writes through `keepSecrets`.
- **State flow** - the timers live in memory. `openOne` sets one, and `close` clears it.
- **Layer responsibilities** - sdk: the token answer, the record field, the timers and the alert · server: none.
- **Source-of-truth files** - [`code://packages/sdk/src/connectors/channel.ts`](../../../../packages/sdk/src/connectors/channel.ts), [`code://packages/sdk/src/connectors/oauth.ts`](../../../../packages/sdk/src/connectors/oauth.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - The host refreshes a redirect token](task-01-the-host-refreshes-a-redirect-token.md) | done | - |

## Risks and tradeoffs

- A plugin that still refreshes a redirect token through `x-ahpd/connectors/secret` leaves `signedIn` as it was. The host then refreshes once more than it needs.
- A very short `expires_in` makes refreshes frequent. No provider in this repository answers one.

## Resume state

- **Done so far:** task 01, 2026-12-26. See [implemented.md](implemented.md).
- **Next action:** none.
- **Open questions:** none.
- **Watch out for:** a refresh reopens the connector, which clears its alerts and its views, as a put does.

## Final verification checklist

- [x] `pnpm vitest run packages/sdk/test/connectors-redirect-signin.test.ts` passes.
- [x] `pnpm typecheck` and `pnpm build` pass.
