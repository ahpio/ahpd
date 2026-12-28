---
title: The daemon is a row of its own services
created: 2026-12-28
refs:
  - git://e4d502eb0 - ahpd main when the facts were checked
  - git://2d9c4e08c - the last commit that holds briefs/the-host-keeps-a-machines-services.md, whose open point 10 this brief carries
  - "[code://packages/server/src/service.ts#L41-L45](../../packages/server/src/service.ts#L41-L45) - the daemon's unit `ahpd`, or `ahpd@<name>`, and its launchd label `dev.ahpd.daemon`"
  - "[code://packages/services/src/systemd/units.ts#L24](../../packages/services/src/systemd/units.ts#L24) - the systemd kind reads only units named `ahpd-<name>.service`"
  - file:///github/ahp-review/ahpd-forks/beorn-ahpd/services-and-deploy/README.md - beorn's machines run ahpd under process-compose
  - "[code://packages/server/src/commands/update.ts#L268](../../packages/server/src/commands/update.ts#L268) - `ahpd update`"
---

# The daemon is a row of its own services

A person sees the machine's services in `@ahpd/services`, and ahpd is one of the programs on that machine.
This brief asks whether ahpd shows as a row of its own list, and whether a deploy may update it.

## What others do

Not researched for this brief.

## What ahpd has today

- **The daemon installs itself** with `ahpd service install`, as the systemd unit `ahpd`, or `ahpd@<name>`, and as the launchd label `dev.ahpd.daemon`.
- **The systemd kind reads only units named `ahpd-<name>.service`.** The daemon's own unit does not match, so it is not a row.
- **`ahpd update`** updates the daemon.
- **beorn's machines** run ahpd under process-compose, so there it is a row of that file. The services review records it.

## Who writes

- **`@ahpd/services`**, and the daemon's `service.ts`.

## The change

- The daemon's own unit shows as a row of the services list.

## Open points

1. **Whether the daemon is a row at all.**
2. **Which operations it offers.** Stopping or restarting it from its own list cuts the caller off.
3. **Updating it.** Whether `@ahpd/deploy` may update ahpd, or `ahpd update` stays the only way.
