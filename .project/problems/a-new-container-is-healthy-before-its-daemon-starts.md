---
title: A new container is healthy before its daemon starts
status: open
date: 2026-11-29
severity: major
blocks:
  - plans/daemon/20261129-2230-the-image-installs-its-own-sdk/task-02-the-image-keeps-its-sdk-file.md
refs:
  - "[code://Dockerfile#L114-L115](../../Dockerfile#L114-L115) - the health check, `ahpd status --json`"
  - "[code://packages/server/src/daemon.ts#L262-L283](../../packages/server/src/daemon.ts#L262-L283) - `running`: a record whose pid is alive is a running daemon"
  - "[code://packages/server/src/config.ts#L794](../../packages/server/src/config.ts#L794) - `daemon.json` is in the configuration folder, in the volume"
  - "[code://docker/entrypoint.sh#L77-L94](../../docker/entrypoint.sh#L77-L94) - the plugin install and update that run before the daemon"
  - "[code://docker/test/smoke.sh#L190-L235](../../docker/test/smoke.sh#L190-L235) - `check_upgrade`, which reads the plugin list once the container is healthy"
---

## Symptom

On 2026-11-29, `bash docker/test/smoke.sh ahpd:sdk-fix` failed twice on this host in *an upgrade swaps the image and keeps the plugin*.
The plugin list said `@ahpd/webhook` 0.15.0 is `incompatible` with sdk `0.16.0-rc.3`.
The container's log ended after the update of `@ahpd/web`, before the update of `@ahpd/webhook`, and the daemon had not started.
The same steps by hand, with a wait for `healthy`, loaded webhook 0.16.0-rc.2 as `ready`.
The `image` job passed the same case on `1e3b36eac`.

## Cause

`docker rm -f` kills the old container's daemon, and its `daemon.json` stays in the volume with pid 7.
In the new container, pid 7 is a process of the entrypoint, so `running` reads the record as a live daemon.
`ahpd status --json` then succeeds, and Docker marks the container `healthy` while the entrypoint still updates the plugins.

## Impact

- `check_upgrade` fails when the entrypoint's updates take longer than the first health probe, 30 s after the start.
- A Compose service that waits for `service_healthy` can start before the daemon listens.

## Workaround

None.

## Fix

- The entrypoint removes `daemon.json` before its first step, because no daemon of this container runs yet.
- `running` also compares a start time or a boot id that the record holds, so a record from another container is stale.
