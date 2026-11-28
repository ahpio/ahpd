---
title: An ACP agent shows its own work - implemented
date: 2026-11-28
refs:
  - "[code://packages/agent-acp/src/session/turn.ts](../../../../packages/agent-acp/src/session/turn.ts)"
  - "[code://packages/agent-acp/src/session/handlers.ts](../../../../packages/agent-acp/src/session/handlers.ts)"
---

Work an ACP agent starts on its own now shows as a turn with origin `agent`.
The turn ends when the server goes quiet, when a prompt starts, or when a person stops it.

## What was built

- [`code://packages/agent-acp/src/session/handlers.ts`](../../../../packages/agent-acp/src/session/handlers.ts) - `sessionUpdate` opens a turn of the agent's own for an update outside every turn and every load.
- [`code://packages/agent-acp/src/session/turn.ts`](../../../../packages/agent-acp/src/session/turn.ts) - `openOwnTurn` and `endOwnTurn`.
  - The own turn uses the same `startTurn` as a prompted turn, so it is on `ctx.watchedTurn` and the record.
  - `mappingFor` is the mapping builder that `send` built inline, and both now call it.
  - The turn says `chat/turnStarted` itself.
  - It ends as complete after `ownTurnQuietMs` with no word from the server.
  - A permission or a question that a person must answer holds the clock.
  - `sendMessage` ends it before the prompt starts.
- [`code://packages/agent-acp/src/session.ts`](../../../../packages/agent-acp/src/session.ts) - `abort` ends an own turn as cancelled after it sends `session/cancel`.
- [`code://packages/agent-acp/src/session/quiet.ts`](../../../../packages/agent-acp/src/session/quiet.ts) - `OWN_TURN_QUIET_MS`, 30000.
- The `ownTurnQuietMs` option is in `AcpOptions`, the record schema, the bounds, the live keys and the README.
- [`code://packages/agent-acp/test/fixtures/acp-server.mjs`](../../../../packages/agent-acp/test/fixtures/acp-server.mjs) - `--own-after=<ms>` sends a message and a tool call with no prompt.

## Verified

- `agent-acp-own-turn.test.ts` passes 3 cases.
  - The updates show in a turn with origin `agent`, which ends after the quiet time.
  - That turn is in the chat's turns and in the record.
  - A prompt sent during an own turn ends it first.
  - A stop ends it as cancelled.
- The agent-acp suite passes 403 cases in 26 files.
- `pnpm typecheck` passes.

## Departures from the plan

- The ACP v2 `state_update` with `idle` is not handled.
  - agent-acp reads `session/update` with the SDK's v1 schema.
  - That schema refuses a `state_update`, so the update never reaches `heard`.
- A prompt sent during an own turn ends the own turn in no chat history, as a replaced turn.
  - The host says the client's `chat/turnStarted` before it calls `sendMessage`.
  - So every client's state has already replaced the own turn.
  - The host then drops the late `chat/turnComplete` as stale.
  - The record still keeps the own turn.
- A stop ends an own turn as cancelled at once.
  - The plan did not say what a stop does, and an own turn has no prompt answer to wait for.
- The fixture mode waits on a timer, because no client request starts the agent's own work.
- No line in `docs/updates/v0_16.md`, by instruction.

## Left for later

- A `state_update` with `idle`, once agent-acp speaks ACP v2.
