---
title: Implement the systemd user kind adapter
status: done
depends:
  - task-02-services-core.md
layer: "services systemd"
refs:
  - "[briefs/the-host-keeps-a-machines-services.md](../../../briefs/the-host-keeps-a-machines-services.md) - systemd kind specification"
  - "[code://packages/server/src/service.ts](../../../../packages/server/src/service.ts) - `systemctl --user` command conventions"
---

## Objective

Implement the `systemd` `ServiceKindAdapter` supporting INI-preserving unit and timer files, sidecar metadata, `ahpd vault exec` secret delivery, batch live state, drift detection, `daemon-reload`, and bounded `journalctl` logs.

## Files

- `CREATE: packages/services/src/systemd/units.ts` - INI-preserving parser and writer for `<prefix><name>.service` and `.timer` units, including `vault exec` wrapping and `NotifyAccess=all` for `Type=notify`.
- `CREATE: packages/services/src/systemd/sidecar.ts` - atomic mode `0600` sidecar JSON store for non-unit neutral fields and accepted revision snapshots.
- `CREATE: packages/services/src/systemd/systemctl.ts` - injectable `systemctl --user` and `journalctl --user` runner with version check, batch `show`, lifecycle verbs, and unreachable detection.
- `CREATE: packages/services/src/systemd/index.ts` - `systemdKindAdapter` wiring unit files, sidecars, drift classification, `daemon-reload` drift logging, and `ServiceKindAdapter` callbacks.

## Steps

1. Implement `src/systemd/units.ts` to parse and splice managed unit keys while preserving unknown keys, comments, and order.
2. Implement `ahpd vault exec service:<row>` wrapping for `$secret` env entries, refusing non-own users and adding `NotifyAccess=all` only for `Type=notify`.
3. Implement `src/systemd/sidecar.ts` for atomic sidecar persistence, sha256 revisions, and drift classification.
4. Implement `src/systemd/systemctl.ts` with an injectable command runner for `version`, batch `show`, lifecycle verbs, `daemon-reload`, and bounded `journalctl` reads.
5. Implement `src/systemd/index.ts` combining units, sidecars, drift cache invalidation, and `daemon-reload` drift logging, and wire it in `src/plugin.ts`.

## Validation

- Run `npx tsc -p packages/services` and confirm clean compilation.

## Resume

Done.
Implemented `src/systemd/` with INI-preserving unit and timer rendering, sidecar JSON, `allowedUsers` opt-in, `vault exec` wrapping, drift classification, `daemon-reload` drift logging, and bounded `journalctl`.
