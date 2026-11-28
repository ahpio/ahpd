---
title: An MCP sign-in follows its token - implemented
date: 2026-11-28
refs:
  - git://4b59c5d4f - the base the build started from
  - "[code://packages/agent-claude/src/session/servers.ts](../../../../packages/agent-claude/src/session/servers.ts)"
  - "[code://packages/agent-claude/src/session/customizations.ts](../../../../packages/agent-claude/src/session/customizations.ts)"
  - "[code://packages/sdk/src/host/handshake.ts](../../../../packages/sdk/src/host/handshake.ts)"
  - "[code://packages/sdk/src/types/session.ts](../../../../packages/sdk/src/types/session.ts)"
---

A Claude session's MCP server keeps waiting for a sign-in when its reconnect fails.
A token aimed at a server already signed in renews its header.
An expired targeted token takes the header away, and the server reads `authRequired` with reason `expired`.
Task 04 is not built.

## What was built

- [`code://packages/agent-claude/src/session/servers.ts`](../../../../packages/agent-claude/src/session/servers.ts) - the sign-in state of each server: `wanted`, the new `signedIn` map and `lapsed` set, and the `expired` method.
- [`code://packages/agent-claude/src/session/customizations.ts`](../../../../packages/agent-claude/src/session/customizations.ts) - a server in `lapsed` reads `authRequired` with reason `expired`.
- [`code://packages/sdk/src/host/handshake.ts`](../../../../packages/sdk/src/host/handshake.ts) - a targeted token reaches every chat of its session, and `expireToken` asks the chats before it sends `auth/required`.
- [`code://packages/sdk/src/types/session.ts`](../../../../packages/sdk/src/types/session.ts) - the optional `Session.expired(resource, server)`.

## Verified

- `packages/agent-claude/test/agent-claude-mcp-sign-in.test.ts` - 3 tests pass: a failed reconnect, a renewal, an expiry.
- `packages/sdk/test/authenticate-target.test.ts` - 9 tests pass, with a renewal case and three expiry cases.
- The agent-claude suite: 76 files, 754 tests pass.
- The sdk suite: 296 files, 5439 tests pass and 6 are skipped.
- The computer suite: 44 files, 700 tests pass and 4 are skipped.
- `pnpm -s typecheck` passes.

## Departures from the plan

- Task 02 - `discover` moves a signed-in server that reports `needs-auth` back to `wanted` with the metadata it published, without a new fetch.
- Task 02 - a server leaves `wanted`, `signedIn` and `lapsed` when the CLI no longer reports it, in `refreshMcp`.
- Task 02 - a token with no target still reaches only a waiting server, so a renewal must name its server.
- Task 03 - a lapsed server reads `expired` while the CLI reports it `connected`, `pending` or `needs-auth`.
- Task 03 - a lapsed server that the CLI reports `disabled` or `failed` reads as the CLI says.
- Task 03 - the Claude backend now takes the expiry, so the old sdk expiry test runs on a backend with no `expired`.
- Task 03 - the nested session in `packages/sdk/src/sessions/nested.ts` has no `expired`, so a nested Claude session still gets `auth/required`.
- Task 03 - the nested `authenticated` still checks its own awaited resources, so a renewal of a nested server that has signed in is refused there.

## Left for later

- Task 04 - not built, because the plan is wrong about the code; see the plan's Resume state.
- `docs/sdk/AUTHENTICATION.md` - task 04 step 5, not written.
