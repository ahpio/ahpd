---
title: A plugin connection is held to its grants
created: 2026-11-28
refs:
  - git://6e9bf9a94 - main when the facts were checked
  - "[code://packages/sdk/src/host/admission.ts#L365](../../packages/sdk/src/host/admission.ts#L365) - `admit`, which returns before any check on a host with no users directory"
  - "[code://packages/sdk/src/host/actions.ts#L163](../../packages/sdk/src/host/actions.ts#L163) - the action gate, which checks only where there are users"
  - "[code://packages/sdk/src/host/chatactions.ts#L2026](../../packages/sdk/src/host/chatactions.ts#L2026) - a config write check that trusts every connection with no users"
  - "[code://packages/sdk/src/host/chatactions.ts#L2324](../../packages/sdk/src/host/chatactions.ts#L2324) - a second config write check that trusts every connection with no users"
  - "[code://packages/sdk/src/plugins/plugins.ts#L1459-L1479](../../packages/sdk/src/plugins/plugins.ts#L1459-L1479) - a plugin's own principal, with the grants its entry names"
---

# A plugin connection is held to its grants

A plugin's own connection can do only what its entry's `grants` say, on every host.
Today a host with no users directory, the one-person setup, checks nothing, so a plugin there reaches every daemon method whatever its entry grants.
The goal: a plugin is held to its grants with or without a users directory.
A person on a one-person host is trusted as today.

## What ahpd has today

- A plugin connects as `plugin:<name>`, a principal whose `can` answers from the `grants` its entry names (`plugins.ts:1459-1479`).
- `admit` at `admission.ts:365` returns at once when `ctx.options.users === undefined`, before it asks the principal anything.
- The action gate at `actions.ts:163` and the config write checks at `chatactions.ts:2026` and `chatactions.ts:2324` trust every connection the same way.
- So on a one-person host, a plugin whose entry grants `session:write` alone can call every method the host serves.
  A config write and typing into a terminal are among them.

## Who writes

No open PR on ahpio/ahpd and no other session's worktree changes these files at 6e9bf9a94.

## The change

- A connection whose principal is a plugin is always checked against its entry's grants.
  The check is at the command gate, the action gate and the two config write checks.
- A host with no users directory still trusts its root connection and every connection that is not a plugin, as `docs/sdk/USERS.md` says.
- A refusal there asks for no sign-in, because the host has no users to sign in to.
