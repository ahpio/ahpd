---
title: The host sets no cookie for a redirect sign-in, and its callback rests on the state
status: accepted
date: 2026-12-27
refs:
  - "[code://packages/sdk/src/connectors/channel.ts](../../packages/sdk/src/connectors/channel.ts) - `browserSession` and the state check in `callback`"
  - "[code://packages/server/src/commands/authorize.ts](../../packages/server/src/commands/authorize.ts) - `browserSessionOver`, which reads the bearer a request carries"
---

## Context

A redirect sign-in ends at the host's callback, which a provider sends the browser back to.
The callback refuses a browser signed in to the host as another person, and falls back to the state when the browser has no host session.
The host keeps no browser session: ahpw sends its token as an `Authorization: Bearer` header, and a browser following the provider's redirect sends no such header.
So every callback today rests on the state alone: one the host issued, used once, within ten minutes, bound to the person who started.
The state proves who started the sign-in, not which browser finishes it, so a person who gets hold of the sign-in link in time can finish it with their own provider account.

## Decision

The host sets no cookie for a redirect sign-in, and the callback rests on the state when the browser carries no host session.
Source: Softov, 2026-12-27, asked whether the host should set its own login cookie so the callback can check the browser session: "leave as it is. note on decision for now."

## Consequences

The host keeps one credential, the bearer a client sends on purpose, and nothing a browser sends on its own.
No route has to guard against requests another site makes with a cookie.
A sign-in link carried to another browser can still be finished there within the state's ten minutes.
The browser check in the callback engages only once a client presents a host credential at the callback.

## Options

- **A narrow cookie for the callback alone**, set when a sign-in starts, for one sign-in and a few minutes. Lost for now: a credential the browser sends on its own is a new way in, and it must be set on the address the provider redirects to, which a tunnel or a proxy can change.
- **A browser session cookie for the host**, which later routes could reuse. Lost: it opens every route to requests another site makes, and needs its own guard against them.
