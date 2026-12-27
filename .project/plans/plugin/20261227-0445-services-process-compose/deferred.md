---
title: Opt-in process-compose service kind - deferred
date: 2026-12-27
---

Items intentionally deferred from the `process-compose` kind per Softov's decisions on 2026-12-27.

| What | Why it waits | Where it goes |
| --- | --- | --- |
| Multi-replica row expansion (`<name>-0`, `<name>-1`, ...) | Not needed for the single-VPS core case (Decision 4A) | future `process-compose` follow-up |
| Custom `/proc` memory polling loop and `ahpd cgroup exec` memory caps | Requires host cgroup command and extra polling loop (Decision 4A) | future host + `process-compose` follow-up |
| Missed-cron catch-up loop | Native `schedule.cron` ships first without background catch-up re-runs (Decision 4A) | future `process-compose` follow-up |
| Configurable `extensionPrefix` (`x-hh-*` compatibility) | Specific to external fork layout; not needed for `@ahpd/services` core (Decision 4A) | future `process-compose` follow-up |
| Multiple unstarted new rows deadlocking `project update` | If two or more new rows are saved before any is started, each blocks the others from starting and the only way out is removing one. Possible fix: write new rows with `disabled: true` until their first start (Softov, 2026-12-27, chose to defer after #822). | future process-compose follow-up |
| `kubernetes` service kind | Postponed until there is a real cluster to test on; see deploy plan's `deferred.md` | [plans/plugin/20261225-2347-deploy-plugin/deferred.md](../20261225-2347-deploy-plugin/deferred.md) |
