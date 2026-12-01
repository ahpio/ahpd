---
title: A tool call and a server say more
created: 2026-12-01
refs:
  - git://da2af9b01 - the commit of ahpd the facts were checked at, origin/main after 0.16.0
  - git://9f04a0193e28 - the commit of VS Code main the reference facts were checked at
  - git://661626d0e72f - VS Code's 1.148.0 tag, which has all three keys
  - git://58d151c6e5ca - VS Code shows a command's working directory on its approval
  - git://23159ab76436 - VS Code shows an MCP server's traffic in the server's output channel
  - git://8c4e391c4c5a - VS Code shows the working time and output tokens of a running response
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentToolCallMeta.ts#L56-L63 - `vscode.terminalWorkingDirectory` and `vscode.terminalEnvironment`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/codex/codexAgent.ts#L4312 - Codex, the one agent that sets the working directory upstream
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/chat/browser/agentSessions/agentHost/stateToProgressAdapter.ts#L2267 - the window reads it from any host
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/otlp/mcpServerLogsChannel.ts#L6-L50 - `vscode.agentHost/mcpServerLogs`, its channel template, and what may not go into it
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/chat/browser/agentSessions/agentHost/agentHostCustomizationService.ts#L487-L501 - the window subscribes a server's channel on any connection
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentModelCallMeta.ts - `vscode.modelCall` on a usage report, with its required ids
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/chat/browser/agentSessions/agentHost/stateToProgressAdapter.ts#L1164-L1170 - the duration and output tokens the response stats read
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/chat/browser/chatProgressConfiguration.ts#L60-L92 - `chat.responseStats` and `chat.responseStatsTokens`, and their defaults
  - "[code://packages/agent-claude/src/kinds.ts#L23-L27](../../packages/agent-claude/src/kinds.ts#L23-L27) - Claude's `Bash` as a `terminal` tool call"
  - "[code://packages/agent-claude/src/session/query.ts#L154-L175](../../packages/agent-claude/src/session/query.ts#L154-L175) - Claude's `Bash` sent to the host's shell when the host runs it"
  - "[code://packages/sdk/src/machines/terminals.ts#L489-L558](../../packages/sdk/src/machines/terminals.ts#L489-L558) - the host's terminal knows its shell's directory from shell integration"
  - "[code://packages/sdk/src/tools/shell.ts#L109-L110](../../packages/sdk/src/tools/shell.ts#L109-L110) - the host's shell keeps its directory between commands"
  - "[code://packages/sdk/src/host/telemetry.ts#L28-L52](../../packages/sdk/src/host/telemetry.ts#L28-L52) - ahpd's OTLP channels: the host's log, traces and metrics"
  - "[code://packages/sdk/src/host/spawn.ts#L1365-L1368](../../packages/sdk/src/host/spawn.ts#L1365-L1368) - the pass-through an ACP agent reaches an HTTP MCP server by"
  - "[code://packages/agent-claude/src/session/stream.ts#L160-L186](../../packages/agent-claude/src/session/stream.ts#L160-L186) - Claude's usage, counted at each call's start and delta"
  - "[code://packages/agent-claude/src/session/parts.ts#L148-L170](../../packages/agent-claude/src/session/parts.ts#L148-L170) - the turn's total, sent on each `chat/usage`"
  - "[code://.project/ideas/turn-and-model-call-diagnostics.md](../ideas/turn-and-model-call-diagnostics.md) - the idea that holds `vscode.modelCall` and the turn tracker; this brief covers the first"
---

# A tool call and a server say more

VS Code added three small keys that a window reads from any host, and ahpd sends none of them.
A command's approval names the folder it runs in, and an MCP server has a log a window can open.
A model call says how fast it answered.
The goal is ahpd sending each one where its agent or its host knows the value.

## What others do

All facts are VS Code's at `9f04a0193e28`. The 1.148.0 tag has all three keys and their readers.

### A command's working directory

- A `terminal` tool call's `_meta` can carry `vscode.terminalWorkingDirectory`, the command's directory in its own path syntax.
- `vscode.terminalEnvironment` names the environment, when the command does not run on the host's machine.
- The window shows them on the confirmation card, in the session list's Allow row, and on the Approve anyway card. It reads them from any host.
- Only Codex sets them upstream, from its approval request.

### A log per MCP server

- An MCP server customization advertises `_meta['vscode.agentHost/mcpServerLogs']`, a channel template: `ahp-otlp://mcp-logs/<session>/<server>/{level}`, with the two segments in base64url.
- A subscriber gets that server's traffic as `otlp/exportLogs`, sent only to that subscriber.
- The records never go to the host's log, the host's OTLP stream, telemetry or an exporter, because they can hold tool arguments, paths and stderr.
- The window subscribes when the server's output channel is at Debug or Trace, or when the person opens it. It does so on any connection.
- Copilot fills it from its SDK's session diagnostics.

### A model call's speed

- A usage report can carry `_meta['vscode.modelCall']`, with `schemaVersion: 1`. `sdkSessionId` and `eventId` are required.
- It can carry `durationMs`, `outputTokens`, the time to the first token, and the call's ids and model.
- `chat.responseStats` shows how long the agent has worked and its output tokens while a response runs. `chat.responseStatsTokens` shows the tokens as a speed or a count.
- The speed is the latest model call's output tokens over its duration, read from `vscode.modelCall`. The count is the response's tokens so far.
- At main, `chat.responseStats` is on by default, and the tokens show as a speed outside Insiders.
- At 1.148.0, `chat.responseStats` is on in Insiders only, and shows a count there.

## What ahpd has today

- No file in `packages/` sets `vscode.terminalWorkingDirectory`, `vscode.agentHost/mcpServerLogs` or `vscode.modelCall`.
- Claude's `Bash` is a `terminal` tool call ([`code://packages/agent-claude/src/kinds.ts#L23-L27`](../../packages/agent-claude/src/kinds.ts#L23-L27)). When the host runs the shell, `Bash` goes to the host's shell tool ([`code://packages/agent-claude/src/session/query.ts#L154-L175`](../../packages/agent-claude/src/session/query.ts#L154-L175)).
- The host's shell keeps its directory between commands ([`code://packages/sdk/src/tools/shell.ts#L109-L110`](../../packages/sdk/src/tools/shell.ts#L109-L110)). Its terminal knows that directory from shell integration ([`code://packages/sdk/src/machines/terminals.ts#L489-L558`](../../packages/sdk/src/machines/terminals.ts#L489-L558)).
- ACP's `execute`, pi's `bash` and cofold's `shell_exec` are `terminal` tool calls too.
- ahpd's OTLP channels are the host's log, traces and metrics ([`code://packages/sdk/src/host/telemetry.ts#L28-L52`](../../packages/sdk/src/host/telemetry.ts#L28-L52)).
- ahpd sees MCP traffic where it is in the path. That is the pass-through an ACP agent reaches an HTTP server by ([`code://packages/sdk/src/host/spawn.ts#L1365-L1368`](../../packages/sdk/src/host/spawn.ts#L1365-L1368)), and the host's own tools server.
- The Claude CLI runs its own MCP servers.
- Claude's usage is counted at each call's `message_start` and `message_delta` ([`code://packages/agent-claude/src/session/stream.ts#L160-L186`](../../packages/agent-claude/src/session/stream.ts#L160-L186)). The turn's total goes on each `chat/usage` ([`code://packages/agent-claude/src/session/parts.ts#L148-L170`](../../packages/agent-claude/src/session/parts.ts#L148-L170)).
- The idea `turn-and-model-call-diagnostics` held `vscode.modelCall` back because no window read it. `chat.responseStats` reads it now.

## Who writes

- `packages/agent-claude/src/session/query.ts`: plans `claude/20261128-0534-one-cli-runs-a-conversation` and `claude/20261124-0943-an-mcp-servers-skills-show-and-load` changed it. Both are built and wait for review.
- `packages/sdk/src/host/spawn.ts` and the ACP pass-through: plans `acp/20261129-0949-an-acp-agent-reaches-mcp-through-the-host` and `acp/20261130-2040-the-mcp-proxy-lets-go-of-every-call` are planned there. Branch `acp/20261128-2009-an-acp-agent-shows-its-own-work` and the fork's `beorn/main` change `spawn.ts` and `opening.ts`.
- The brief *A hook shows its outcome* changes how the Claude backend reads SDK messages.

## The change

- A `terminal` tool call carries `vscode.terminalWorkingDirectory` where the backend knows the command's directory when it asks for approval.
  - For the host's shell tool, it is the shell's directory at that moment.
- An MCP server whose traffic ahpd carries advertises `vscode.agentHost/mcpServerLogs`, and its channel sends that server's traffic to the subscriber only.
  - The records stay out of the host's log, its OTLP stream and its telemetry.
- Each Claude model call's usage carries `vscode.modelCall`, with the call's duration and output tokens.
- A 1.148 window and a window from VS Code main read all three from ahpd.
- ahpw reads `outputTokens` today, and can read the call's speed too.

## Questions for the plan

- The plan must ask Softov whether `vscode.terminalEnvironment` is sent for a command in a computer.
- The plan must ask Softov to confirm that MCP logs cover only ACP-proxied and host servers, not the Claude CLI's own servers.

## Open points

- Not checked: whether the Claude CLI names a `Bash` command's directory when it asks for approval. This matters when the host does not run the shell.
- Not checked: whether an ACP agent's permission request names a command's directory, for example `codex-acp`.
- Not checked: whether the Claude Agent SDK exposes an MCP server's traffic or stderr.
- Not checked: which ids the SDK gives a model call, to fill the required `sdkSessionId` and `eventId`.
