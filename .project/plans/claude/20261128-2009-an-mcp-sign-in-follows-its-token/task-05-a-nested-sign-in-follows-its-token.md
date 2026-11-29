---
title: A nested sign-in follows its token
status: doing
depends: [task-03-an-expired-token-shows-on-the-server.md]
layer: "sdk"
refs:
  - "[code://packages/sdk/src/sessions/nested.ts#L1763-L1813](../../../../packages/sdk/src/sessions/nested.ts#L1763-L1813) - the nested `authenticated` and `expired`"
  - "[code://packages/sdk/src/host/handshake.ts#L214-L236](../../../../packages/sdk/src/host/handshake.ts#L214-L236) - `expireToken`, the clock the host inside runs too"
  - npm://@microsoft/agent-host-protocol@1.1.0 - `authenticate` carries `expiresIn`, and no message expires a token on a client's word
  - git://fc8b490fa - beorn's renewal: a targeted token reaches every chat, recorded only after the reconnect takes
  - git://e1a23f511 - beorn's expiry: `expired(resource, server)` answers whether the backend took it
---

## Objective

A Claude session that runs in a computer renews a server that has signed in.
An expired token there removes the header inside, and the server reads `authRequired` with reason `expired`.

## Files

- `UPDATE: packages/sdk/src/types/session.ts:934-954` - `authenticated` takes an optional `expiresIn` in seconds.
- `UPDATE: packages/sdk/src/host/handshake.ts:1093` - each chat gets the token's `expiresIn`.
- `UPDATE: packages/sdk/src/sessions/nested.ts:494-502` - an `expiring` set of the tokens handed inside with an expiry.
- `UPDATE: packages/sdk/src/sessions/nested.ts:1287` - a new host inside clears `expiring`.
- `UPDATE: packages/sdk/src/sessions/nested.ts:1763-1813` - `authenticated` takes a targeted token for any server and sends `expiresIn`; `expired` reads `expiring`.
- `UPDATE: packages/sdk/test/nested-proxy.test.ts:649-714` - a renewal, an expiry, and a token with no expiry.
- `UPDATE: packages/sdk/test/authenticate-target.test.ts:230` - the host gives a chat the token's `expiresIn`.
- `UPDATE: docs/sdk/AUTHENTICATION.md:86-88` - a nested session's renewal and expiry.

## Steps

1. Add the optional `expiresIn` to `Session.authenticated`.
2. Pass `expiresIn` to each chat in the `authenticate` handler of `handshake.ts`.
3. Check the awaited resources in the nested `authenticated` only for a token with no target.
4. Send `expiresIn` with the token to the host inside.
5. Keep each targeted token sent with an expiry in `expiring`.
6. Clear `expiring` when a new host inside starts.
7. Answer true in the nested `expired` for a token in `expiring`, and remove it.
8. Write the tests and update the docs.
9. Answer the nested `expired` true when the server inside reads `expired`.
10. Answer it false when the host inside sends `auth/required`.
11. Add a case where the backend inside takes no expiry, and the client out here gets `auth/required`.

## Validation

- `nested-proxy.test.ts`: a renewal reaches a signed-in server inside.
- `nested-proxy.test.ts`: a token with `expiresIn` runs out inside, and the server reads `authRequired` with reason `expired`.
- `nested-proxy.test.ts`: a token with no expiry makes `expired` answer false.
- `authenticate-target.test.ts`: a chat gets the token's `expiresIn`, and no value for a token without one.
- `nested-proxy.test.ts`: a backend inside with no `expired` leaves the client out here with `auth/required`.
- The sdk, agent-claude and computer suites pass.

## Resume

The expiry reaches the host inside through `expiresIn` on `authenticate`, which AHP 1.1.0 already has.
AHP 1.1.0 has no message for a client to expire a token, and ahpd has no `x-ahpd` method for it.
The nested session sends the token with the same `expiresIn`, so the host inside keeps its own clock.
That clock calls the inner backend's `expired`, and the server state comes out as the session's own.
The host inside gets the token a moment after the host out here, so its clock runs out a moment later.
The nested `expired` answers true for a token it sent with an expiry, and does not wait for the state inside.
An inner backend that takes no expiry leaves the client out here with no `auth/required`, because the nested session carries no `auth/required` out.
A targeted token goes inside whether its server waits or not, and the host inside refuses a server its session does not publish.
The shape follows `git://fc8b490fa` and `git://e1a23f511`, which match #513.
A token goes in `expiring` only after the host inside answers, as a renewal there is recorded only after its reconnect.
The nested `expired` answers false when the host inside has gone, as a backend with no running CLI answers false there.
On 2026-11-29 the review found a regression in `8d25e23e0`. Step 7 answers true for every token sent with an expiry, so a backend inside with no `expired` leaves its client with no signal. Steps 9 to 11 fix it.
Neither commit hands `expiresIn` to a session, so the optional `expiresIn` of `authenticated` is new in this task.
