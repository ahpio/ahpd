---
title: Wire people into unified config writer, root _meta, docs, and parity tests
status: done
depends:
  - task-02-configure-cli-and-status.md
layer: "packages/server, packages/sdk, docs"
refs:
  - "[code://packages/server/src/rootconfig.ts](../../../../packages/server/src/rootconfig.ts) - CONFIG_KEY_CLASS, PEOPLE_OFF_NOTE, servedDaemonValues, and writeDaemonConfig"
  - "[code://packages/sdk/src/types/users.ts#L580-L635](../../../../packages/sdk/src/types/users.ts#L580-L635) - Users port interface"
  - "[code://packages/sdk/src/access/users.ts#L2035-L2055](../../../../packages/sdk/src/access/users.ts#L2035-L2055) - fileUsers implementation"
  - "[code://packages/sdk/src/host/root.ts#L960-L1035](../../../../packages/sdk/src/host/root.ts#L960-L1035) - root state _meta advertised to ahpw"
  - "[code://packages/server/test/config-write-parity.test.ts](../../../../packages/server/test/config-write-parity.test.ts) - HTTP and WS read/write parity test suite"
  - "[code://docs/server/CONFIGURE.md](../../../../docs/server/CONFIGURE.md) - configuration guide"
  - "[code://docs/server/USERS.md](../../../../docs/server/USERS.md) - people directory documentation"
---

## Objective

Wire `people` into the unified config writer from PR #815 as `root-only` with `PEOPLE_OFF_NOTE`, and expose `ahpd.people` in SDK root `_meta`.
Update docs and extend the parity test suite.

## Files

- `UPDATE: packages/server/src/rootconfig.ts` - classify `people` as `root-only` per Softov's schema choice, attach `PEOPLE_OFF_NOTE` to `people` and `people.enabled`, remove legacy `users` on write, and warn on remote on-to-off transitions.
- `UPDATE: packages/sdk/src/types/users.ts` - add optional synchronous `empty?(): boolean` to `Users`.
- `UPDATE: packages/sdk/src/access/users.ts` - implement `empty()` on `fileUsers` using its synchronous file read.
- `UPDATE: packages/sdk/src/host/root.ts` - advertise `'ahpd.people': { enabled, empty? }` in `metaFor`, showing `empty` only to root or `user:read` holders.
- `UPDATE: packages/server/test/config-write-parity.test.ts` - cover `people` in classification, HTTP/WS read and write parity, `rootFor` projection, and remote disable warnings.
- `UPDATE: docs/server/CONFIGURE.md` - document `"people": { "enabled": true, "file": "./users.json" }`, default file, and deprecated `"users"` alias.
- `UPDATE: docs/server/USERS.md` - document the `people` switch, empty directory behaviour, and lockout warning.

## Steps

1. Update `CONFIG_KEY_CLASS`, `servedDaemonValues`, `daemonRootConfig.schema()`, and `writeDaemonConfig` in `packages/server/src/rootconfig.ts` for `people` and `PEOPLE_OFF_NOTE`.
2. Add `empty?(): boolean` to `Users` in `packages/sdk/src/types/users.ts` and implement it in `packages/sdk/src/access/users.ts`.
3. Advertise `'ahpd.people': { enabled, empty? }` in `metaFor` in `packages/sdk/src/host/root.ts`, gating `empty` on root or `user:read`.
4. Extend `packages/server/test/config-write-parity.test.ts` and SDK root tests for `people`, legacy `users` normalization, remote disable warnings, and `_meta['ahpd.people']`.
5. Update `docs/server/CONFIGURE.md` and `docs/server/USERS.md` with the `people` switch and accurate lockout wording.

## Validation

- Run `pnpm build`, `./node_modules/.bin/tsc -p tsconfig.json --noEmit`, and server plus SDK test suites.
- Run `node scripts/boundary.mjs && node scripts/sdk-range.mjs && node tools/i18n-check.mjs` and confirm zero errors.
