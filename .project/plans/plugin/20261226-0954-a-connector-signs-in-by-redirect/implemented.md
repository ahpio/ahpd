---
title: A connector signs in by redirect - implemented
---

## What exists now

- An adapter's `signIn` may have `flow: 'redirect'`, with declared endpoints or its own `url` and `exchange`.
- The start answers the provider's URL with a state, a PKCE challenge and the host's callback as `redirect_uri`.
- `/plugins/connectors/callback` takes a state once, within ten minutes, exchanges the code and runs the put as the starter.
- `refreshSignIn` in `@ahpd/sdk` answers the refreshed values, and a plugin writes them back with `x-ahpd/connectors/secret`.

## What was verified

- `pnpm test packages/sdk/test/connectors-redirect-signin.test.ts`: 15 cases pass.
- `pnpm test packages/server/test/plugin-route.test.ts`: the new cases pass with the rest.
- `pnpm typecheck` and `pnpm build` pass.

## Where it departed from the plan

- Nothing departed. No adapter of the shipped plugins uses the flow yet.
