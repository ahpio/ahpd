---
title: An attachments case reads the prompt of the case before it
status: open
date: 2026-11-30
severity: minor
blocks: []
refs:
  - git://33a338782 - main at the sighting, CI run 46351899547, job linux (1/2)
  - "[code://packages/agent-claude/test/attachments.test.ts#L78-L80](../../packages/agent-claude/test/attachments.test.ts#L78-L80) - `settle`, a wait of 30 timer ticks"
  - "[code://packages/agent-claude/test/attachments.test.ts#L52](../../packages/agent-claude/test/attachments.test.ts#L52) - the reader pushes to `sdk.said` as it is when the prompt comes"
  - "[code://packages/agent-claude/test/attachments.test.ts#L27-L31](../../packages/agent-claude/test/attachments.test.ts#L27-L31) - `reset` puts a new array in `sdk.said` for each case"
---

## Symptom

Two cases of `packages/agent-claude/test/attachments.test.ts` failed on Linux at `33a338782`:

- `inlines a pasted text up to 64 KiB and names what is larger` read no prompt: `expected [] to deeply equal [...]`.
- `inlines a text of exactly the limit, which is the largest one that fits` read two prompts. The first is the prompt of the case before it, with `note.txt` and `long.txt`, and the second is its own.

The other 302 files of the shard passed.

## Cause

Each case waits 30 timer ticks for its prompt, and the session reads the attached files before it sends the prompt.
On a busy runner, the reads took longer than 30 ticks, so the first case checked an empty array.
The next case's `open` then called `reset`, which put a new array in `sdk.said`.
The first session's prompt came after that, and the reader pushed it into the new array, so the second case read two prompts.

The four other mocks that read prompts this way share the wait and the reset: `agent-claude-tools-before-turn`, `agent-claude-late-steer`, `agent-claude-model-refusal` and `agent-claude-prompt-after-restart`. They read no file before the prompt, and none of them failed.

## Impact

Main is red at `33a338782` with no fault in the code. A failed case can also fail the case after it.

## Workaround

None. A rerun is not a fix.

## Fix

Candidates, none chosen yet:

- Wait for the prompt with `vi.waitFor`, not a count of ticks, and let each reader push to the array of its own case.
- Wait for more ticks. This makes the race less likely and keeps it.
