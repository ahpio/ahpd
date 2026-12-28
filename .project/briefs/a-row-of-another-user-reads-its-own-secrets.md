---
title: A row of another user reads its own secrets
created: 2026-12-28
refs:
  - git://e4d502eb0 - ahpd main when the facts were checked
  - "[plans/vault/20261224-0945-the-vault-starts-a-program-with-secrets/implemented.md](../plans/vault/20261224-0945-the-vault-starts-a-program-with-secrets/implemented.md) - *Left for later*, line 36, with no `deferred.md`"
  - "[plans/plugin/20261226-2314-systemd-cross-user-credentials/plan.md](../plans/plugin/20261226-2314-systemd-cross-user-credentials/plan.md) - cross-user `systemd-system` units with `LoadCredential=`"
  - "[code://packages/services/src/systemd/system.ts#L242](../../packages/services/src/systemd/system.ts#L242) - `systemd-system`: cross-user units through `ahpd-systemd-helper`"
  - "[code://packages/services/src/launchd/index.ts#L63](../../packages/services/src/launchd/index.ts#L63) - launchd: `supportsUser: false`"
  - "[code://packages/services/src/process-compose/index.ts#L71](../../packages/services/src/process-compose/index.ts#L71) - process-compose: `supportsUser: false`"
---

# A row of another user reads its own secrets

**TBC** - to be checked.

A program that runs as an OS user other than ahpd's cannot read the vault file.
The vault plan left "per-service cross-user vault files" for later, and no `deferred.md` holds it.
This brief keeps the item until Softov checks whether anything is left of it.

## What others do

Not researched for this brief.

## What ahpd has today

- **`systemd-system`** runs a unit as another OS user, and hands it its secrets with `LoadCredential=` through `ahpd-systemd-helper`.
- **launchd and process-compose** set `supportsUser: false`. They run every row as ahpd's own OS user, and refuse a `user` field.
- **So no kind** runs a row as another user and reads the vault file for it.

## Who writes

- **`@ahpd/services`**: each kind says whether it supports `user`.

## The change

- None, if every kind keeps running as ahpd's user or uses its supervisor's own credentials.
- A file of secrets per row, owned by the row's user, if a later kind runs as another user with no credentials of its own.

## Open points

1. **Whether the item is closed** by `LoadCredential=` and the two kinds that refuse `user`.
