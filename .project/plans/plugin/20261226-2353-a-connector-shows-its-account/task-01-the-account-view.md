---
title: The account view
status: done
depends: []
layer: "sdk, whatsapp, instagram, docs"
refs:
  - "[code://packages/sdk/src/plugins/view.ts](../../../../packages/sdk/src/plugins/view.ts) - the `account` surface and the `Image` kind"
  - "[code://packages/instagram/src/profile.ts](../../../../packages/instagram/src/profile.ts) - the Instagram account view"
  - "[code://packages/whatsapp/src/profile.ts](../../../../packages/whatsapp/src/profile.ts) - the WhatsApp account view"
---

## Objective

Each WhatsApp and Instagram connector shows an Account view on the `account` surface, with Meta's profile and the picture inline.

## Files

- `UPDATE: packages/sdk/src/plugins/view.ts` - `RECORD_SURFACES`, the `Image` kind, `IMAGE_VARIANTS` and `isImageUrl`.
- `UPDATE: packages/sdk/src/plugins/views.ts` - a record's view is checked against `RECORD_SURFACES`.
- `UPDATE: packages/sdk/src/plugins/validate.ts` - a `view` capability names one of `RECORD_SURFACES`.
- `UPDATE: packages/sdk/src/types/plugin.ts` - `RecordSurface`, which `ViewHandle` takes.
- `CREATE: packages/instagram/src/profile.ts` - the view, the read for each setup, the picture and the schedule.
- `UPDATE: packages/instagram/src/plugin.ts` - the view on open, after a check and every 6 hours.
- `UPDATE: packages/instagram/src/adapter.ts` - the `account` view capability.
- `CREATE: packages/whatsapp/src/profile.ts` - the view, the number and business profile reads, the picture.
- `UPDATE: packages/whatsapp/src/adapter.ts` - the `account` view capability, the view on open and after a check.
- `UPDATE: packages/whatsapp/src/graph.ts` - `getPhoneNumber` takes its fields, and `fetchPicture` reads the CDN with no token.
- `UPDATE: packages/whatsapp/src/plugin.ts` - the 6-hour schedule.
- `UPDATE: docs/plugins/PLUGINS.md` - the `account` surface and the `Image` kind.
- `UPDATE: packages/whatsapp/README.md` - the Account view.
- `UPDATE: packages/instagram/README.md` - the Account view.

## Steps

1. Add `account` to the surfaces a record may show a view on, and keep `main` alone on a plugin's page.
2. Add the `Image` kind, whose literal `url` is an http(s) URL or a raster `data:` URL.
3. Build each plugin's account view, and show it on open before any read.
4. Read the profile in the background on open, after each check and every 6 hours.
5. Put the picture in the data as a `data:` URL, and name a picture too large or of another type.
6. Test each setup, a refresh, a failure and the picture against a fake Graph API.

## Validation

- `packages/sdk/test/plugin-view.test.ts` - the `Image` kind, and the `account` surface on a record and not on a plugin's page.
- `packages/sdk/test/plugin-validate.test.ts` - an `account` view capability on an adapter and an engine.
- `packages/instagram/test/instagram.test.ts` - *the account view*: each setup, the retry, a failure, the schedule, the picture's limits, a wrong token.
- `packages/whatsapp/test/whatsapp.test.ts` - the account view's reads, a failure, a check, the schedule, the picture's limit and a missing token.

## Resume

Done 2026-12-26.
The plan asked for a route that serves the picture, gated as the view is.
A plugin route is not told who calls, so the picture rides in the view's data instead, which the connectors channel gates.
