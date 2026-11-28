---
title: An ACP tool call's title is one short line
created: 2026-11-28
refs:
  - git://6e9bf9a94 - main when the facts were checked
  - "[code://packages/agent-acp/src/mapping.ts#L148-L160](../../packages/agent-acp/src/mapping.ts#L148-L160) - ACP's `title`, used whole as the call's `displayName`"
  - "[code://packages/agent-acp/src/mapping.ts#L233](../../packages/agent-acp/src/mapping.ts#L233) - the same text as `invocationMessage`"
  - "[code://packages/agent-acp/src/mapping.ts#L345](../../packages/agent-acp/src/mapping.ts#L345) - the same text as `pastTenseMessage`"
---

# An ACP tool call's title is one short line

A person reads an ACP tool call by a short name.
Today Codex's `exec_command` puts the whole shell script in the call's `title`.
ahpd shows it as the call's name, as its running line and as its done line, so one long command fills the chat three times.
The goal: the name is the title's first line, cut to 80 characters, and the whole command stays in the call's input.

## What ahpd has today

- `mapping.ts:148` and `mapping.ts:160` set `displayName` to ACP's `title` as it came.
- `invocationMessage` at `mapping.ts:233` and `pastTenseMessage` at `mapping.ts:345` repeat `displayName`.
- Every snapshot that holds the call holds that text three times.

## Who writes

No open PR on ahpio/ahpd and no other session's worktree changes `packages/agent-acp/src/mapping.ts` at 6e9bf9a94.

## The change

- `displayName` is the first line of the title, cut at 80 characters with an ellipsis.
- The cut counts characters with `Array.from`, so it never splits a surrogate pair and leaves half an emoji.
- The call's input keeps the full title, so a client that opens the call reads the whole command.
