---
title: An ACP turn ends when its server goes quiet
created: 2026-11-28
refs:
  - git://6e9bf9a94 - main when the facts were checked
  - "[code://packages/agent-acp/src/session/opening.ts#L502](../../packages/agent-acp/src/session/opening.ts#L502) - `initialize`, awaited with no bound"
  - "[code://packages/agent-acp/src/session/opening.ts#L617-L626](../../packages/agent-acp/src/session/opening.ts#L617-L626) - `session/resume`, `session/load` and `session/new`, awaited with no bound"
  - "[code://packages/agent-acp/src/session/turn.ts#L481](../../packages/agent-acp/src/session/turn.ts#L481) - `session/prompt`, awaited with no bound"
  - "[code://packages/agent-claude/src/session/query.ts#L43-L51](../../packages/agent-claude/src/session/query.ts#L43-L51) - `HANDSHAKE_MS`, the bound the Claude backend puts on its CLI's handshake"
  - "[code://packages/sdk/src/tools/clientcalls.ts#L118](../../packages/sdk/src/tools/clientcalls.ts#L118) - `DEFAULT_CLIENT_TOOL_TIMEOUT_MS`, the bound on a client's tool call"
  - https://agentclientprotocol.com/protocol/prompt-turn - ACP's prompt turn, which sets no time limit on any call
---

# An ACP turn ends when its server goes quiet

An ACP chat must never stay stuck on a server that stopped talking.
Today a server that is alive and silent holds its turn, and the chat behind it, for as long as the process lives.
The goal: such a turn fails with a reason that names the call, how long it waited and the bound.
The chat then takes the next message.

## What others do

- ACP sets no time limit on `initialize`, `session/new`, `session/load` or `session/prompt`. A client decides how long it waits.
- ahpd's Claude backend bounds its CLI's handshake at 120 s (`HANDSHAKE_MS`). A CLI that does not answer is a CLI that died, and the turn fails.
- ahpd bounds a client's tool call at 10 minutes (`DEFAULT_CLIENT_TOOL_TIMEOUT_MS`), and zero means no limit.

## What ahpd has today

- `initialize` at `opening.ts:502` and the three opening calls at `opening.ts:617-626` are awaited with no timer.
- `session/prompt` at `turn.ts:481` is awaited with no timer.
- agent-acp has no `setTimeout` on any of these paths. Its timers are the exit grace of a closing process and the idle drop of a listing.
- A server that answers `initialize` and then says nothing leaves the turn open, and every later message waits behind it.

## Who writes

No open PR on ahpio/ahpd and no other session's worktree changes `packages/agent-acp/src/session/` at 6e9bf9a94.

## The change

- Each opening call has a silence bound. The clock starts again at every message the server sends.
  So a long replay of a big conversation is not cut.
- A prompt has the same bound until its first output. After the first output it has ten times that bound, because a model that reasons can be quiet for minutes.
- A tool call the server reported and has not finished is not silence. Each open tool call has its own, longer bound, and its updates restart it.
- A request that waits on a person, such as a permission or a question, is not silence, and no bound ends it. (defaulted: a person decides; the session already shows that it needs input.)
- When a bound runs out, the turn fails with a reason that names the call, its age and the bound. The chat is free for the next message.
- Each bound is an agent-acp option with a default.
  The defaults are 60 s for an opening call and for a prompt's first output.
  After the first output a prompt has 600 s, and an open tool call has 900 s.
  Zero means no limit, as it does for a client's tool call.
- A turn is the chat's running turn only once its prompt is sent.
  So a server that never comes up does not leave an `activeTurn` that nothing ends.

## Not in this brief

- A stop that the server never answers: [a-stopped-acp-turn-ends-without-the-servers-answer.md](a-stopped-acp-turn-ends-without-the-servers-answer.md).
- Work the server starts on its own: [an-acp-agent-shows-the-work-it-starts-itself.md](an-acp-agent-shows-the-work-it-starts-itself.md).
