---
title: A session serves its connectors as MCP Apps - implemented
date: 2026-12-29
refs:
  - "[code://packages/sdk/src/host/mcpchannel.ts](../../../../packages/sdk/src/host/mcpchannel.ts)"
---

A connector's path opens a page in a client, and every client lists and calls its tools over an `mcp://` channel.
A call from a client is the caller's own: gated, asked, run with their grants and audited with the session.

## What was built

- [`code://packages/sdk/src/host/mcpchannel.ts`](../../../../packages/sdk/src/host/mcpchannel.ts) - the settings file, its resolve and its save, the channel URI and the two methods.
- [`code://packages/sdk/src/connectors/channel.ts`](../../../../packages/sdk/src/connectors/channel.ts) - `settings`, and `connector/update`'s references and `replace`.
- [`code://packages/sdk/src/access/vault.ts`](../../../../packages/sdk/src/access/vault.ts) - `vaultRefusal`, the vault's rule, shared with `ahpd vault`.
- [`code://packages/sdk/src/host/connectorswitches.ts`](../../../../packages/sdk/src/host/connectorswitches.ts) - `channel` and `mcpApp` on each entry, and `note`.
- [`code://packages/sdk/src/host/spawn.ts`](../../../../packages/sdk/src/host/spawn.ts) - `hostToolCallAsks`, which reads a session that is not running from its record.
- [`code://packages/sdk/src/host/chatactions.ts`](../../../../packages/sdk/src/host/chatactions.ts) - `keepGrant`, which keeps a grant in the record of a session that is not running.
- [`code://packages/sdk/src/host/admission.ts`](../../../../packages/sdk/src/host/admission.ts) - a provider's `authorize` excuses a resolve, and a write of a settings file is gated as `connector/update`.
- [`code://packages/sdk/src/host.ts`](../../../../packages/sdk/src/host.ts) - the route of an `mcp://` request.
- [`code://packages/sdk/src/host/approvals.ts`](../../../../packages/sdk/src/host/approvals.ts) - the `channel` source.
- [`code://packages/server/src/commands/options.ts`](../../../../packages/server/src/commands/options.ts) - `connectorCallNotes`.

## Verified

- `packages/sdk/test/host-connector-mcp-channel.test.ts`: 22 cases, the rows of the plan's *Answers*.
- `pnpm typecheck`, `pnpm i18n` and `node tools/schema.mjs` pass, and 28 related test files pass.
- The full `pnpm test` after task 05: 833 files and 13041 tests pass, 2 files and 72 tests skipped.
- After task 10: 34 cases in that file, with the settings file, a save of it in VS Code's sequence, references and `replace`.
- After task 12: 42 cases in that file. The full `pnpm test` passes, with the census of `options.users` reads given the new read.
- Not yet: Softov's VS Code check, in [connector-mcp-channel-checks.md](../../../pending/connector-mcp-channel-checks.md).

## Departures from the plan

- Task 05 fixed three faults found live against VS Code at `f5b2b95f`, on 2026-12-29:
  - VS Code sends no `capabilities.mcpApps`, so the host sent it no `channel` and its Tools page said *No tools*. Every client is now served, as Softov chose.
  - A session that was not running carried a `channel` in its snapshot, and `tools/list` on it answered `-32008`, no such session. The channel now opens any session the host knows.
  - VS Code resolves the page before it reads it, and `resourceResolve` was refused. The page now answers it.
- Task 06 made the page JSON under `connectors://<adapter>/<id>.json`, so VS Code opens it as JSON rather than plain text.
- Task 07 made the page the connector's settings file, after Softov's check in VS Code, and a save of it the connector's `connector/update`.
- Task 08 let `connector/update` take a new `$secret` reference by the vault's rule, and a save clear what the file leaves out, through `replace`.
- Task 09 asks a new reference of the connector's owner as well, the new owner where the update moves it.
- Task 10 followed a live loss of three secrets on an unchanged save. A put now deletes a secret only after it has stored and opened, and never one its record still references.
- Task 11 made a connector entry's `name`, and the file's key, the connector's id, with the title and account as the display name.
- Task 12 made a connector's channel say `notifications/tools/list_changed` when its tools move. A put now says its connectors once, after it opens the connector, so a save no longer flickers its channel.

## Left for later

- Part 2 and the open points - see [deferred.md](deferred.md).
