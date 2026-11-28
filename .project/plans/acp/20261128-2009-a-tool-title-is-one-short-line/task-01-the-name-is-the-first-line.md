---
title: The name is the first line
status: todo
depends: []
layer: "agent-acp"
refs:
  - "[code://packages/agent-acp/src/mapping.ts#L140-L165](../../../../packages/agent-acp/src/mapping.ts#L140-L165) - where the title is read"
---

## Objective

A tool call's name, running line and done line are the title's first line, at most 80 characters.

## Files

- `UPDATE: packages/agent-acp/src/mapping.ts:140-165` - a `glossOf(title)` helper sets `displayName`.
- `CREATE: packages/agent-acp/test/agent-acp-tool-title.test.ts` - a long multi-line title, and one cut inside an emoji.
- `UPDATE: docs/updates/v0_16.md` - one line in the rc.2 section, under the heading of its area.

## Steps

1. Write `glossOf`: the first line, trimmed, cut at 80 characters with `Array.from`, and an ellipsis when cut.
2. Use it for `displayName` at both places in `mapping.ts`.
3. Keep the whole title in the call's input.
4. Write the tests.
5. Add the release note.

## Validation

- `agent-acp-tool-title.test.ts`: a 3-line script becomes its first line; a cut never leaves half an emoji.
- The agent-acp suite passes.

## Resume

