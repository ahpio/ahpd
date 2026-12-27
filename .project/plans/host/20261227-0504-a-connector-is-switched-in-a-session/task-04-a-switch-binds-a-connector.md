---
title: A switch binds and unbinds a connector while the session runs
status: done
depends: [task-03-a-session-lists-its-connectors.md]
layer: "sdk, server"
refs:
  - "[code://packages/sdk/src/host/chatactions.ts](../../../../packages/sdk/src/host/chatactions.ts) - `session/customizationToggled`"
  - "[code://packages/server/src/commands/run.ts](../../../../packages/server/src/commands/run.ts) - `onRefs`"
---

## Objective

A toggle of a connector's customization writes its decision, and every open session it reaches is published again and retooled.
A change to the connectors does the same.

## Files

- `UPDATE: packages/sdk/src/host/connectorswitches.ts` - `toggle` and `moved`.
- `UPDATE: packages/sdk/src/host/chatactions.ts` - a connector's toggle goes to the switches.
- `UPDATE: packages/sdk/src/types/host.ts` - `Host.connectorsMoved`.
- `UPDATE: packages/sdk/src/host.ts` - serve it.
- `UPDATE: packages/server/src/commands/run.ts` - `onRefs` calls it.
- `UPDATE: packages/sdk/test/host-connector-switches.test.ts` - the cases.

## Steps

1. Take the decisions of a toggle as the existing branch takes them, with the connector's default as the store's base.
2. Keep the session's own decision in memory, and forget it with the session.
3. Publish and retool each open session whose list or bindings moved.
4. Add `connectorsMoved` to the host, and call it from `onRefs`.

## Validation

- A toggle on gives the tools, a toggle off takes them away.
- A folder decision reaches a session in that folder, and a global one every session.

## Resume

- Built `toggle` and `moved`, `Host.connectorsMoved`, and the branch in `session/customizationToggled` after `keeps`. The daemon's `onRefs` calls `connectorsMoved`.
- Tests: `packages/sdk/test/host-connector-switches.test.ts` (13 cases).
