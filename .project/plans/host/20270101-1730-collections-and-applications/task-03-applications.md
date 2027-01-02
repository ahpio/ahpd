---
title: An application is data that names resources
status: done
depends: []
layer: "@ahpd/sdk, @ahpd/server"
refs:
  - "[code://packages/sdk/src/apps/apps.ts](../../../../packages/sdk/src/apps/apps.ts) - the descriptor, its checks and the manager"
---

## Objective

A row of `x-ahpd-apps://` keeps an application descriptor that owns no data and grants no access.

## Files

- `CREATE: packages/sdk/src/apps/apps.ts` - the descriptor, `checkApp`, `createApps`.
- `UPDATE: packages/server/src/commands/run.ts` - create the manager beside the collections.

## Steps

1. Write the descriptor and its checks.
2. Serve the list of applications.

## Validation

- `packages/sdk/test/apps.test.ts`: 3 cases.

## Resume

Done 2027-01-01.
