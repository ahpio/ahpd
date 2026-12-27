---
title: WhatsApp checks each connector's signature and keeps its files where the connector says
status: done
depends: []
layer: whatsapp
refs:
  - "[code://packages/whatsapp/src/plugin.ts#L171-L222](../../../../packages/whatsapp/src/plugin.ts#L171-L222) - the route's check per connector"
  - "[code://packages/whatsapp/src/adapter.ts#L719-L746](../../../../packages/whatsapp/src/adapter.ts#L719-L746) - `localPathFor`, the connector's file access"
  - "[code://packages/sdk/src/utils/inside.ts](../../../../packages/sdk/src/utils/inside.ts) - the path helper it uses"
---

## Objective

A WhatsApp change is taken only when the connector it names signed the body.
`send_file`, `upload_media` and `download_media` read and write local files as the connector's `files` setting says.

## Files

- `UPDATE: packages/whatsapp/src/plugin.ts` - check each named connector's secret, drop the changes of one that did not sign.
- `UPDATE: packages/whatsapp/src/adapter.ts` - the `files` and `folders` fields, and `localPathFor` before each read or write.
- `UPDATE: packages/whatsapp/src/types.ts` - `files` and `folders` on the connector's config.
- `UPDATE: packages/whatsapp/README.md` - the two fields and the per-connector check.
- `UPDATE: packages/whatsapp/test/whatsapp.test.ts` - a body signed by another connector, and each file mode.
- `DELETE: .project/problems/a-whatsapp-action-reads-and-writes-any-local-path.md` - fixed once Softov picked the `session` default.
- `DELETE: .project/problems/a-whatsapp-webhook-passes-with-any-connectors-secret.md` - fixed here.

## Steps

1. Parse the body before the check, and find the connectors its changes name.
2. Keep the connectors whose own secret signs the body, or a `simulate` connector with no signature.
3. Answer `401` when no named connector signed it, as before.
4. Drop the changes of a named connector that did not sign it, and show that on its view.
5. Add `files` and `folders` to the schema, with `any` as the default.
6. Resolve each local path with `localPathFor` before `readFile` or `writeFile`.

## Validation

- `pnpm test packages/whatsapp`: 9 tests, with the two new ones.

## Resume

Done 2026-12-26. The default of `files` is Softov's to pick, so it stays `any`.
