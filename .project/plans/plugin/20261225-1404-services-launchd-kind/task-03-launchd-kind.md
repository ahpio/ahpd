---
title: Implement launchd kind adapter and XML plist renderer
status: done
depends:
  - task-02-core-pending-apply.md
layer: "services launchd"
refs:
  - "[briefs/the-host-keeps-a-machines-services.md](../../../briefs/the-host-keeps-a-machines-services.md) - launchd kind specification"
  - "[code://packages/server/src/service.ts#L140-L420](../../../../packages/server/src/service.ts#L140-L420) - existing launchctl and plist conventions"
  - "[code://packages/services/src/systemd/index.ts](../../../../packages/services/src/systemd/index.ts) - ServiceKindAdapter implementation reference"
  - "[code://packages/services/src/plugin.ts](../../../../packages/services/src/plugin.ts) - kind wiring in plugin apply"
---

## Objective

Implement the `launchd` `ServiceKindAdapter` with a zero-dependency XML plist parser/renderer, sidecar tracking saved-versus-applied revisions, an injectable `launchctl` client, and full PR 1 security parity.

## Files

- `CREATE: packages/services/src/launchd/plist.ts` - XML plist 1.0 parser and renderer escaping XML values, refusing control characters and DOCTYPE/binary plists, preserving unmanaged keys, wrapping `ahpd vault exec service:<row>`, and mapping `KeepAlive`, `StartInterval`, `StartCalendarInterval`, `ExitTimeOut`, and log paths.
- `CREATE: packages/services/src/launchd/sidecar.ts` - mode `0600` atomic sidecar JSON under `<configDir>/services/launchd/<name>.json` tracking `acceptedRevision`, `appliedRevision`, and drift classification.
- `CREATE: packages/services/src/launchd/launchctl.ts` - injectable `RunCommand` wrapper for `launchctl` (`gui/<uid>`, `list`, `print`, `bootstrap`, `bootout`, `kickstart`, `kill`, `enable`, `disable`) and bounded log tailing.
- `CREATE: packages/services/src/launchd/index.ts` - `createLaunchdKind` enforcing `allowedUsers` opt-in, `editTakesEffect: 'apply-and-restart'`, `pendingApply`, prefixed-plist adoption via `accept`, and unreachable degradation.
- `UPDATE: packages/services/src/plugin.ts` - enable `launchd` by default on `darwin`, read `launchd` options (`agentDir`, `labelPrefix`, `logDir`), and allow injecting `launchctl` command runner and `uid` in test overrides.
- `UPDATE: packages/services/src/index.ts` - export `createLaunchdKind`, `LAUNCHD_CAPABILITIES`, and plist/sidecar/launchctl helpers.
- `UPDATE: packages/services/package.json` - add `launchd` to `keywords`, `contracts.kinds`, and `optionsSchema.properties.launchd` (with `readOnly` per Open Question 5).

## Steps

1. Implement `packages/services/src/launchd/plist.ts` with strict XML escaping, control-character refusal, unmanaged-key preservation, `vault exec` wrapping, and schedule validation per Open Question 4.
2. Implement `packages/services/src/launchd/sidecar.ts` tracking `acceptedRevision`, `appliedRevision`, and drift classification (unadopted, command/unclassified, configure-only).
3. Implement `packages/services/src/launchd/launchctl.ts` with injectable `RunCommand`, `gui/<uid>` targeting, batch `launchctl list`, and bounded log reads.
4. Implement `packages/services/src/launchd/index.ts` with `allowedUsers` opt-in, non-interrupting saves setting `pendingApply`, explicit `apply`/`restart` running `bootout` + `bootstrap`, and `accept` adopting prefixed plists.
5. Wire `launchd` in `packages/services/src/plugin.ts`, `src/index.ts`, and `package.json`.

## Validation

- Run `tsc -p packages/services` and confirm zero errors.
- Confirm `packages/services/src/core/` still never names `launchd` or any other supervisor kind.

## Resume

Done.
Implemented `src/launchd/` (`plist.ts`, `sidecar.ts`, `launchctl.ts`, `index.ts`), wired `darwin` default in `plugin.ts`, and added `rootOnly: true` `launchd` options in `package.json`.
