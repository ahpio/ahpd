---
title: A watcher hears the host's items
status: done
depends: []
layer: "push"
refs:
  - "[code://packages/push/src/plugin.ts](../../../../packages/push/src/plugin.ts) - the `approval` notice"
  - "[code://packages/push/src/watch.ts](../../../../packages/push/src/watch.ts) - the switch and its command"
---

## Objective

A holder of `*:*` turns watching on with `x-ahpd/push/settings`, and their devices then hear each item the host or a plugin owns, once.

## Files

- `CREATE: packages/push/src/watch.ts` - the switch store, the `*:*` check and the `x-ahpd/push/settings` command.
- `UPDATE: packages/push/src/plugin.ts` - registers the command and adds the watchers' devices to the `approval` notice.
- `UPDATE: packages/push/package.json` - names `x-ahpd/push/settings` in `contracts.methods`.
- `UPDATE: packages/push/test/plugin.test.ts` - watch on and off, the check at each send, one notice per device, no input, retries.
- `UPDATE: packages/push/test/push-commands.test.ts` - the command's grants on a host with people.
- `UPDATE: packages/push/README.md` - the command and *Watching the host's approvals*.

## Steps

1. Keep the owners whose switch is on in `push-watch.json`.
2. Serve `x-ahpd/push/settings`, and refuse `watch: true` without `*:*`.
3. On a waiting item owned by `root:` or `plugin:`, add each watcher's `person` devices if `ownerGrants` says `*:*` now.
4. Send one notice per device, keyed by the device id.

## Validation

- `packages/push/test/plugin.test.ts` holds the watching cases.
- `packages/push/test/push-commands.test.ts` holds the command's grants.
- `pnpm vitest run packages/push` passes.

## Resume

Done on 2026-12-28. The host already had `ownerGrants`, so the SDK needed no new API.
