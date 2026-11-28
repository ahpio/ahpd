---
title: A plugin is held to its grants - implemented
date: 2026-11-28
refs:
  - "[code://packages/sdk/src/host/gate.ts](../../../../packages/sdk/src/host/gate.ts)"
  - "[code://packages/server/src/plugins.ts](../../../../packages/server/src/plugins.ts)"
---

A plugin's own connection is held to a list of grants on every host. On a host with no users directory, the list is the entry's `grants`, or else the `needs` the plugin's manifest declares.

## What was built

- [`code://packages/sdk/src/host/gate.ts`](../../../../packages/sdk/src/host/gate.ts) - `unchecked`: the root passes, and with no users every connection passes but a plugin's own.
- [`code://packages/sdk/src/host/admission.ts`](../../../../packages/sdk/src/host/admission.ts) - the command gate uses it, and a refusal with no users asks for no sign-in.
- [`code://packages/sdk/src/host/actions.ts`](../../../../packages/sdk/src/host/actions.ts) - the action gate uses it.
- [`code://packages/sdk/src/host/chatactions.ts`](../../../../packages/sdk/src/host/chatactions.ts) - the two config write checks use it.
- [`code://packages/server/src/plugins.ts`](../../../../packages/server/src/plugins.ts) - `ahpd.needs`, read from the manifest and given to an entry with no `grants` on a host with no users.
- push and webhook declare their `needs`.

## Verified

- `plugin-grants-no-users.test.ts`: 4 cases. With the old gates, the command and the action refusals fail.
- `plugin-connect.test.ts`: 9 cases, among them an entry's own list over the manifest's needs.
- The sdk suite passes 5440 cases. The server, push, webhook, bot and tunnel-devtunnel suites pass.

## Departures from the plan

- The manifest field `ahpd.needs` and the loader change are new. Holding every plugin to its entry alone broke push, webhook, tunnel-devtunnel and agent-claude on a one-person host.
- `unchecked` in `gate.ts` is the one rule the four gates share, in place of four edits of the same line.
