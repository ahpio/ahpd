---
title: A runtime kind starts only when a person asks
status: accepted
date: 2026-11-26
refs:
  - "[briefs/a-list-and-its-kinds.md](../briefs/a-list-and-its-kinds.md) - the runtime class and its start and stop hooks"
  - "[code://packages/sdk/src/tunnels/channel.ts](../../packages/sdk/src/tunnels/channel.ts) - the tunnels, which the host starts by itself at listening"
  - "[plans/plugin/20261126-0538-a-list-holds-runtime-kinds/plan.md](../plans/plugin/20261126-0538-a-list-holds-runtime-kinds/plan.md) - *Answers*: Softov's \"not by itself\", and the stop at close as `(defaulted: ...)`"
---

## Context

A kind of class `runtime`, such as a process-compose service, has `start` and `stop` hooks. The host starts each stored tunnel by itself when it begins to listen. A list's rows are the kind's, and the host keeps none of them.

## Decision

The host never calls a runtime kind's `start` by itself. A row starts when a person runs `start` on it, and stops when a person runs `stop`.

## Consequences

- By default, running rows of a runtime kind outlive the host (`stopOnClose` defaults to `false`), and `close` stops only watches unless a kind explicitly opts into `stopOnClose: true`, as planned in [20261224-0808-a-runtime-kind-outlives-the-host](../plans/plugin/20261224-0808-a-runtime-kind-outlives-the-host/plan.md).
- After a daemon restart, the host starts nothing by itself and reads what is already running from the kind's `state`/`states` hooks.
- Nothing runs that nobody asked for, and a kind with many rows does not start them all at once.
- A host that starts rows by itself, as it does tunnels, can come later. Softov, 2026-11-26: "not by itself. but can change on the future".

## Options

- Start every row at listening, as the tunnels: lost, because nothing should run that nobody asked for yet.
- Start only rows not marked off: lost, because the host would read a field of the kind's record by name.
