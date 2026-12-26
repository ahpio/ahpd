---
title: A connector signs in by redirect
domain: plugin
status: built
priority: high
created: 2026-12-26
revalidated: 2026-12-26
requires:
  - plans/plugin/20261102-1054-a-connector-signs-in-with-a-device-code/plan.md
changes:
  - specs/plugin-contract.md
refs:
  - git://64aee3813 - the commit the brief that asks for this change was written at, `.project/briefs/an-instagram-connector.md`, *A redirect sign-in*
  - "[code://packages/sdk/src/connectors/oauth.ts](../../../../packages/sdk/src/connectors/oauth.ts) - the authorization URL, the code exchange and the refresh, as RFC 6749 and RFC 7636 say"
  - "[code://packages/sdk/src/types/connectors.ts#L414-L496](../../../../packages/sdk/src/types/connectors.ts#L414-L496) - `RedirectSignIn` and what its `url` and `exchange` are given"
  - "[code://packages/sdk/src/connectors/channel.ts#L1313-L1453](../../../../packages/sdk/src/connectors/channel.ts#L1313-L1453) - `startRedirect` and `callback`, which reuse the device flow's entry, outcome and waiters"
  - "[code://packages/sdk/src/plugins/validate.ts#L919](../../../../packages/sdk/src/plugins/validate.ts#L919) - `checkRedirectSignIn`, the registration check"
  - "[code://packages/server/src/commands/run.ts#L166](../../../../packages/server/src/commands/run.ts#L166) - `connectorsCallbackUrl`, the redirect URI the daemon hands out"
  - "[code://packages/server/src/commands/run.ts#L2073](../../../../packages/server/src/commands/run.ts#L2073) - `servedRoutes`, the plugins' routes with the host's callback set last"
  - https://www.rfc-editor.org/rfc/rfc6749#section-4.1 - the authorization code grant
  - https://www.rfc-editor.org/rfc/rfc7636#section-4 - PKCE, the S256 challenge
---

## Goal

A connector signs in with the OAuth 2.0 authorization code flow.
The provider sends the person back to the host, and the host keeps the tokens.
The flow is generic: an adapter declares its provider's endpoints, scopes and client fields, or gives its own `url` and `exchange`.
Instagram is not wired here; a later plan declares its adapter's `signIn` with this flow.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `rg -n "flow: 'device'|startDevice|finishDevice" packages/sdk/src/connectors` - the device flow already keeps an entry, settles an outcome once and answers each waiting finish.
- `rg -n "registerRoute|routeOf|pluginRoutes" packages/sdk/src packages/server/src` - plugin routes are served at `/plugins/<name>/` on the daemon port, or on `routes.port`.
- `rg -n "x-ahpd/connectors/secret" packages/sdk/src` - a plugin already writes a refreshed secret back to the vault.

### Runtime path

```
client -> x-ahpd/connectors/signin -> startRedirect: prepare, state, verifier -> answers { url, state, expires }
client -> x-ahpd/connectors/signin-finish { state } -> waits
browser -> provider -> GET /plugins/connectors/callback?state&code -> callback: state check -> exchangeCode -> finishDevice -> put -> vault
                                                                   -> page; the waiting finish answers the row
plugin -> refreshSignIn(signIn, config) -> token endpoint -> x-ahpd/connectors/secret
```

### Gaps

- Not found: a redirect flow in `signIn` - the brief says so, and the Activepieces plan deferred OAuth2 for the same reason.
- Not found: a host route that is not a plugin's - the callback joins the routes map under `connectors`.

## Answers

| What | Source | Task |
| --- | --- | --- |
| The redirect sign-in is a generic OAuth2 authorization code flow in the SDK, and Instagram is not wired | the lane's brief, 2026-12-26 | 01 |
| The adapter declares the authorize and token URLs and the scopes, or gives callbacks | the lane's brief, 2026-12-26 | 01 |
| The host serves the callback and checks `state`, with PKCE | the lane's brief, 2026-12-26 | 01 |
| Secrets go to the vault through the secret fields, and a refreshed secret is written back | the lane's brief, 2026-12-26 | 01 |
| The callback takes only a pending state it issued, within ten minutes, bound to the person who started it | (defaulted: the conservative reading of the lane's brief; open point 1) | 01 |
| The callback is `/plugins/connectors/callback`, and the host's handler wins over a plugin named `connectors` | (defaulted: plugin routes already have the door, the host check and the `routes.port` listener) | 01 |
| The redirect URI is `--resource` when named, else the listener the routes are on | (defaulted: `--resource` is the public origin; open point 3) | 01 |
| An endpoint is `https`, or `http` on loopback | (defaulted: as an issuer URL is) | 01 |
| Only the fields the sign-in fills are taken from an exchange | (defaulted: an adapter's exchange must not write the client id or another field) | 01 |
| The provider's `error` text is never shown | (defaulted: it arrives in a URL anybody can make) | 01 |
| A refresh is the plugin's: `refreshSignIn` answers the values, and the plugin writes them back | (defaulted: the plugin holds the open connector and knows when a token expires; open point 4) | 01 |

## Proposed architecture

- **Data flow** - the start keeps the verifier, the redirect URI and the config under the state. The callback reads them back.
- **Event flow** - none new; the put raises what a put raises.
- **State flow** - a started redirect lives in memory for ten minutes and settles once, as a device sign-in does.
- **Layer responsibilities** - sdk: the flow, the type, the check and the callback · server: the redirect URI and the route.
- **Source-of-truth files** - [`code://packages/sdk/src/connectors/oauth.ts`](../../../../packages/sdk/src/connectors/oauth.ts), [`code://packages/sdk/src/connectors/channel.ts`](../../../../packages/sdk/src/connectors/channel.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a connector signs in by redirect](task-01-a-connector-signs-in-by-redirect.md) | done | - |

## Risks and tradeoffs

- The browser that comes back is not asked who it is - the state is the only proof, as in OAuth; open point 1.
- A daemon with `routes.allow` serves the callback only if `connectors` is allowed - an operator who lists routes must add it; open point 2.
- A redirect URI from the bind address fails a provider that wants `https` - the operator names `--resource`; open point 3.
- A restart drops every started redirect, so a person who comes back after one starts again.

## Resume state

- **Done so far:** task 01, 2026-12-26.
- **Next action:** none; the open points wait for Softov.
- **Open questions:**
  1. Should the callback also require the starter's own browser session with the host? - proposed: no, as built. The state is used once, lives ten minutes and carries its starter's grants.
  2. With `routes.allow`, should the host's callback always be served on the routes port? - proposed: no, the operator lists `connectors`, as built.
  3. Should the redirect URI have its own option, apart from `--resource`? - proposed: not until a deployment needs it.
  4. Should the host refresh a token by itself before it expires? - proposed: no, the plugin calls `refreshSignIn`, as built.
- **Watch out for:** ahpw draws the Connect button for `flow: 'redirect'`, and opens the URL rather than showing a code.

## Final verification checklist

- [x] `pnpm test packages/sdk/test/connectors-redirect-signin.test.ts` passes.
- [x] `pnpm test packages/server/test/plugin-route.test.ts` passes.
- [x] `pnpm typecheck` and `pnpm build` pass.
