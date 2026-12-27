---
title: Simulation stays on simulate connectors, and served media is not read whole
status: done
depends:
  - task-05-unified-login.md
layer: "instagram, whatsapp"
refs:
  - "[code://packages/instagram/src/adapter.ts](../../../../packages/instagram/src/adapter.ts) - `simulate_inbound` and `actions`"
  - "[code://packages/whatsapp/src/adapter.ts](../../../../packages/whatsapp/src/adapter.ts) - `simulate_inbound` and `actions`"
  - "[code://packages/instagram/src/plugin.ts](../../../../packages/instagram/src/plugin.ts) - the webhook route, which learns the media origin"
  - "[code://packages/instagram/src/media.ts](../../../../packages/instagram/src/media.ts) - the media route"
---

## Objective

`simulate_inbound` is offered and runs only on a connector in simulate mode, on Instagram and on WhatsApp.
Only an entry an App Secret signed sets the media origin, from the `Host` it came to.
The media route never reads a file whole.

## Files

- `UPDATE: packages/instagram/src/adapter.ts` - `actions` leaves `simulate_inbound` out on a live connector, and `run` refuses it there.
- `UPDATE: packages/whatsapp/src/adapter.ts` - the same, with a new `actions`.
- `UPDATE: packages/instagram/src/plugin.ts` - an accepted entry says whether a secret verified it, and only such an entry sets `origin`; `originOf` reads `Host`, not `X-Forwarded-Host`.
- `UPDATE: packages/instagram/src/media.ts` - `HEAD` answers from a `stat`, and `GET` streams the file up to that size.
- `UPDATE: packages/instagram/test/instagram.test.ts` - cases for the three changes.
- `UPDATE: packages/whatsapp/test/whatsapp.test.ts` - a case for `simulate_inbound`.
- `UPDATE: packages/instagram/README.md` - `simulate_inbound` and `publicUrl`.
- `UPDATE: packages/whatsapp/README.md` - `simulate_inbound`.

## Steps

1. Refuse `simulate_inbound` in `run` unless the connector's `simulate` is on, and leave it out of `actions`.
2. Keep `verified` on each webhook entry the route takes, and set `origin` only from an entry a secret verified.
3. Read the origin from `Host` in `originOf`, and give none for a loopback `Host`.
4. Answer `HEAD` from the file's size, and stream `GET` with `createReadStream`.

## Validation

- Run `packages/instagram/test/instagram.test.ts` and `packages/whatsapp/test/whatsapp.test.ts`: the new cases pass.
- `pnpm typecheck`, `pnpm build` and `pnpm test` pass.

## Resume

Done 2026-12-27, from a review of `feat/instagram`.
