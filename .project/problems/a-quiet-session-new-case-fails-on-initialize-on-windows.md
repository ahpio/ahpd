---
title: A quiet session/new case fails on initialize on Windows
status: open
date: 2026-11-30
severity: minor
blocks: []
refs:
  - "[code://packages/agent-acp/test/agent-acp-quiet.test.ts#L72-L76](../../packages/agent-acp/test/agent-acp-quiet.test.ts#L72-L76) - the case, with `openingQuietMs: 300`"
  - "[code://packages/agent-acp/test/agent-acp-quiet.test.ts#L66-L70](../../packages/agent-acp/test/agent-acp-quiet.test.ts#L66-L70) - the case of a silent `initialize`, at the same bound"
  - git://ec8d1b2b0 - main at the sighting
---

## Symptom

On 2026-11-30, `check-windows` on main failed in job `windows (1/4)` at `ec8d1b2b0`.
The case `fails a turn whose server never answers session/new` expected `acp: session/new had no word from the server`.
The turn failed with `acp: initialize had no word from the server for 301 ms, past its bound of 300 ms`.

## Cause

`openingQuietMs` bounds `initialize` and `session/new` alike, and the case sets it to 300 ms.
The fixture answers `initialize`, but on a busy Windows runner its first answer came after 300 ms.

## Impact

`check-windows` fails at random on main and on any PR.

## Workaround

None.

## Fix

- The case sets a bound that a Windows start of the fixture meets, such as 2 s, and keeps the silence on `session/new`.
- The case waits for the answer to `initialize` before the bound can apply to `session/new`.
