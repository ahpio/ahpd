---
title: A Claude call says why it runs as its intention, and a run of calls is summed up in a notice when the agent asks
status: accepted
date: 2026-12-29
refs:
  - "[code://packages/agent-claude/src/input.ts#L281-L285](../../packages/agent-claude/src/input.ts#L281-L285) - `getClaudeIntention`, the description of a `Bash` or `Monitor` call"
  - "[code://packages/agent-claude/src/input.ts#L295-L301](../../packages/agent-claude/src/input.ts#L295-L301) - `shellLine`, a `Bash` row's line with its intention in place of the verb"
  - git://github.com/microsoft/vscode@ad791506 - `chatTerminalToolProgressPart.ts` L2138-L2155, a terminal row titled `<intention> <command>`; `claude/claudeToolDisplay.ts` L375-L381, the Claude line `Running <command>`; `copilot/mapSessionEvents.ts` `getToolIntention`, a shell call's description as its intention
  - "[code://packages/agent-claude/src/session/query.ts#L1217-L1232](../../packages/agent-claude/src/session/query.ts#L1217-L1232) - a `tool_use_summary` drawn as a notice"
  - "[code://packages/agent-claude/src/options.ts#L233-L262](../../packages/agent-claude/src/options.ts#L233-L262) - `toolUseSummaries` and `agentProgressSummaries`, off by default"
  - "[code://packages/agent-claude/src/session/query.ts#L342-L352](../../packages/agent-claude/src/session/query.ts#L342-L352) - the CLI switches, `CLAUDE_CODE_EMIT_TOOL_USE_SUMMARIES` with them"
  - npm://@anthropic-ai/claude-agent-sdk@0.3.358 - `sdk-tools.d.ts` `BashInput.description`, and `sdk.d.ts` `SDKToolUseSummaryMessage` and `agentProgressSummaries`
---

## Context

Claude writes a `description` on each `Bash` and `Monitor` call: what the call does, in plain words, for the person.
Anthropic's own Claude Code extension draws it as the row's title.
ahpd drew the line of VS Code's Claude agent, `Running <command>`, and dropped the description.
VS Code's Claude agent sets no intention. Its Copilot agent sets a shell call's description as the intention and keeps `Running <command>` as the line.
VS Code's terminal row puts the intention in place of the verb: `<intention> <command>`.
AHP has a field for it: a call's `intention`, on `chat/toolCallStart`, `chat/toolCallReady` and the call's state.

The CLI also sends a `tool_use_summary` after a run of calls, when `CLAUDE_CODE_EMIT_TOOL_USE_SUMMARIES` is set.
The SDK fills a subagent's `task_progress` summary when `agentProgressSummaries` is on.
Each is one more model call on the session's login.
AHP has no field for a line that covers several calls.

## Decision

- A `Bash` or `Monitor` call carries its `description` as its `intention`, live, on its confirmation card and read back from its transcript.
- Softov's answer: a `Bash` call with an intention has the line `<intention> <first line of the command>`, running and ran, as VS Code's terminal row titles it. The line is set in ahpd, so every client draws it. Without an intention the line stays `Running <command>` and `Ran <command>`.
- A `Task` or `Agent` call carries no intention: its description is its row's line already. An MCP tool carries none: its `description` is a value it acts on.
- Softov's answer: the two summaries are per-agent options, `toolUseSummaries` and `agentProgressSummaries`, both off by default, because each costs model calls.
- A `tool_use_summary` is a `systemNotification` part with `_meta: { kind: 'toolUseSummary', toolCallIds }`, in the chat of the agent that made the first call it covers.

## Consequences

Every client draws why a command runs, and the command beside it.
VS Code titles a terminal row from the intention and the command itself, so its row does not change.
The model's words are escaped as markdown, so they cannot be read as formatting.
A summary is drawn by any client from its `content` alone, and a reply that relays a turn's markdown does not relay it.
`transcript.ts` reads no summary back, so a session read back from disk shows none.

## Options

- The description alone as the line: lost, because the row would lose the command.
- `intention` only, and each client builds the title as VS Code's does: lost, because ahpw, ahpc and ahp-desk would each need the change.
- A summary as a markdown part: lost, because it reads as the model's own words, and a bot's reply relays a turn's markdown.
- A summary on each covered call's `_meta`: lost, because no client draws it, and the line belongs after the run, not on one row.
