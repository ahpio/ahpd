---
title: A process names its row by its full key
created: 2026-12-25
refs:
  - git://f65c5183b - ahpd main when the facts were checked, with #802 merged
  - "[code://packages/sdk/src/types/lists.ts#L327-L328](../../packages/sdk/src/types/lists.ts#L327-L328) - `ListProcess.origin.row`, with no rule on its form"
  - "[code://packages/sdk/src/lists/processes.ts#L124-L134](../../packages/sdk/src/lists/processes.ts#L124-L134) - `mayReadProcess` and `rowKeyOf`: the row key a read is checked against"
  - "[code://packages/sdk/src/lists/processes.ts#L279](../../packages/sdk/src/lists/processes.ts#L279) - the host records the row of a process it starts"
  - "[code://packages/sdk/src/lists/channel.ts#L980-L994](../../packages/sdk/src/lists/channel.ts#L980-L994) - a long operation starts its process with the operation's target"
  - "[plans/plugin/20261225-0401-a-grant-narrows-to-rows/plan.md](../plans/plugin/20261225-0401-a-grant-narrows-to-rows/plan.md) - row-narrowed grants, and patterns over the full row key"
---

# A process names its row by its full key

A row-narrowed grant checks a process against the row it runs for.
The host knows that row only for a process it starts.
For any other process, it takes the row from what the kind reports in `origin.row`.
This change makes that row the full key, so a narrowed read of a process is checked against the right row.

## What others do

Not researched for this brief.

## What ahpd has today

- **A row key is `<id>`, or `<instance>/<id>` on a list with instances.** A grant pattern matches the full key, and `*` never crosses `/`.
- **A process the host starts records its row.** A long operation passes its target, which is already the full key: [`code://packages/sdk/src/lists/channel.ts`](../../packages/sdk/src/lists/channel.ts#L980-L994).
- **Any other process takes its row from the kind.** `rowKeyOf` reads `origin.row` when the host recorded nothing: [`code://packages/sdk/src/lists/processes.ts`](../../packages/sdk/src/lists/processes.ts#L132-L134).
- **`origin.row` has no rule on its form.** Its type says only "the row it runs for": [`code://packages/sdk/src/types/lists.ts`](../../packages/sdk/src/types/lists.ts#L327-L328).
- **A kind that reports only the id breaks the check on a list with instances.** The read is checked against a key of one segment.
  A grant such as `deploy:get:web` then reads that process in every instance, and `deploy:get:staging/*` reads none.
- **A plugin is trusted code** in the daemon's process, so this is a mistake to prevent, not an attack.

## Who writes

- **No plugin in `ahpio/ahpd` reports `origin.row`** at `f65c5183b`. The tests of row-narrowed grants report it, on a list with no instances.
- **The services and deploy plugins** in [the-host-keeps-a-machines-services.md](the-host-keeps-a-machines-services.md) will report processes they did not start, such as a systemd unit's. A deploy list may have instances.
- **`ahpio/ahpd` has no open PR** on these files at `f65c5183b`.

## The change

- `origin.row` is the full row key: `<instance>/<id>` on a list with instances, and `<id>` otherwise.
- The host checks the form of `origin.row` against the list before it uses it for a read.
- The docs and the type comment say the form.

## Open points

1. **What the host does with a row that has the wrong form.** Each way, and what it opens:
   - **Refuse it.** The process is shown only to a reader with the unnarrowed `<list>:get`, and the kind's problem line says why. It is the strictest, and fails closed like the rest of row-narrowed grants.
   - **Fix it up.** The host adds the instance when it can tell which one. Plugins need no change, but the host cannot tell for a process it did not start.
   - **Document only.** Plugins are trusted, so the docs state the form and the host checks nothing. It is the least work and enforces nothing.
2. **A process with no `origin.row`.** Today it is shown only to a reader with the unnarrowed `<list>:get`. Whether that stays.
