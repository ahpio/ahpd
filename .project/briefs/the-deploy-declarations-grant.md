---
title: The deploy declaration's grant
created: 2026-12-28
refs:
  - git://e4d502eb0 - ahpd main when the facts were checked
  - git://2d9c4e08c - the last commit that holds briefs/the-host-keeps-a-machines-services.md, whose open point 9 this brief carries
  - "[briefs/a-list-and-its-kinds.md](a-list-and-its-kinds.md) - *Answers*, line 174: \"Its own grant\", Softov, 2026-11-25"
  - "[code://packages/services/src/core/policy.ts#L433-L440](../../packages/services/src/core/policy.ts#L433-L440) - `deploy` is a command field, beside `exec`, `cwd`, `user`, `type` and `actions`"
  - "[plans/plugin/20261225-1132-services-core-and-systemd/plan.md](../plans/plugin/20261225-1132-services-core-and-systemd/plan.md) - *Answers*: `setCommand` takes `service:command`, gated by `remoteCommands`"
  - "[plans/plugin/20261225-2347-deploy-plugin/plan.md](../plans/plugin/20261225-2347-deploy-plugin/plan.md) - `service:deploy` runs the declared commands"
---

# The deploy declaration's grant

**TBD** - to be decided.

A service's `deploy` declaration names the commands a deploy runs: build, `beforeSwitch` and check.
Whoever may write it decides what code runs on the machine.
Softov's answer and the code disagree on which grant writes it, and Softov decides which one holds.

## What others do

Not researched for this brief.

## What ahpd has today

- **Softov's answer, 2026-11-25:** a deploy declaration is written under its own grant, which no default role holds. [a-list-and-its-kinds.md](a-list-and-its-kinds.md) records it.
- **The code:** `@ahpd/services` treats `deploy` as a command field, with `exec`, `cwd`, `user`, `type` and `actions`. Changing it needs `service:command`, and `remoteCommands` must be on.
- **No *Answers* row** in the services or deploy plans records a change from Softov's answer.
- **Running a deploy** takes `service:deploy`, which runs only the declared commands.

## Who writes

- **`@ahpd/services`** holds the check, in `packages/services/src/core/policy.ts`.

## The change

One of the two, as Softov decides:

- **Keep the code.** The deploy declaration stays under `service:command`. An *Answers* row records that it replaces the answer of 2026-11-25.
- **Follow the answer.** The deploy declaration gets a grant of its own, which no default role holds. A person who may change `exec` may not change `deploy` without it.

## Open points

1. **Which grant writes `deploy`.**
2. **With a grant of its own, `remoteCommands`.** Whether that grant also needs `remoteCommands` on.
