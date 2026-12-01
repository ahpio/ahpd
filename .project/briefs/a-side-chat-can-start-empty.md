---
title: A side chat can start empty
created: 2026-12-01
refs:
  - git://da2af9b01 - ahpd main when the facts were checked, release 0.16.0 and later merges
  - git://9f04a0193e28 - VS Code main when the facts were checked
  - "git://58f5c3a6167c - VS Code: an isolated side chat for the terminal's Explain"
  - "[code://packages/sdk/src/host/sessionmethods.ts#L1592-L1600](../../packages/sdk/src/host/sessionmethods.ts#L1592-L1600) - `createChat`: a side chat carries the source turn's text on its first prompt"
  - "[code://packages/sdk/src/host/sessionmethods.ts#L1836-L1844](../../packages/sdk/src/host/sessionmethods.ts#L1836-L1844) - the side chat's context is the source turn's message text"
  - "[code://packages/sdk/src/host/sessionmethods.ts#L1846-L1857](../../packages/sdk/src/host/sessionmethods.ts#L1846-L1857) - the origin, with the selection, kept on the chat"
  - "[code://packages/sdk/src/host/sessionmethods.ts#L1896-L1900](../../packages/sdk/src/host/sessionmethods.ts#L1896-L1900) - the plugins' preamble joined to that context"
  - "[code://packages/sdk/src/host/handshake.ts#L575-L598](../../packages/sdk/src/host/handshake.ts#L575-L598) - the `vscode.*` flags `initialize` advertises, with no side chat flag"
  - "[code://packages/agent-claude/src/claude.ts#L517](../../packages/agent-claude/src/claude.ts#L517) - Claude, the one agent that starts a side chat"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentHostSideChatMeta.ts#L9-L24 - `vscode.sideChatWithoutContext`, on `initialize` and on `createChat`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/browser/agentHostProtocolClient.ts#L3108-L3117 - the window throws without the flag, and sets it on `createChat` with it
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/agentHostExtensionProtocol.ts#L206-L207 - the flag in the `initialize` result's `_meta`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/protocolServerHandler.ts#L2613-L2616 - the host refuses the flag on a chat that is not a side chat
  - "https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/protocolServerHandler.ts#L2664-L2672 - the flag becomes `includeSourceContext: false`"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L8268-L8272 - the choice is kept with the chat
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/chatContributions/sideChat/sideChatContribution.ts#L42-L56 - the first prompt leaves out the source context and keeps the selection
---

# A side chat can start empty

Softov wants the terminal's Explain to work against ahpd.
A VS Code window opens Explain as a side chat that keeps its origin but not the source chat's history.
The window asks for it only when the host advertises `vscode.sideChatWithoutContext`.
ahpd does not advertise it, so the window throws "This agent host can't create a side chat without source context".

## What others do

VS Code main at `9f04a0193e28`:

- The host advertises `_meta['vscode.sideChatWithoutContext']: true` in its `initialize` result.
- The window sends `createChat` with `source.kind: 'sideChat'` and `_meta['vscode.sideChatWithoutContext']: true`.
- Without the advertised flag, the window throws "This agent host can't create a side chat without source context. Update the agent host to explain this command."
- The host refuses the flag with `InvalidParams` when it is not a boolean, or when the chat is not a side chat.
- With the flag, the host makes the side chat with `includeSourceContext: false`, and keeps the choice with the chat across a reload.
- The first prompt of such a chat leaves out the source turns and a running turn's partial response.
  It keeps the selection's text.
- The chat keeps its origin: the source chat and the turn.
- The window seeds an empty source selection for Explain, so the chat keeps the model, the config and the agent and copies no conversation.

## What ahpd has today

- `createChat` accepts a `sideChat` source, and the side chat carries that turn's text on its first prompt ([`code://packages/sdk/src/host/sessionmethods.ts#L1592-L1600`](../../packages/sdk/src/host/sessionmethods.ts#L1592-L1600)).
- The context is the source turn's message text, with no option to leave it out ([`code://packages/sdk/src/host/sessionmethods.ts#L1836-L1844`](../../packages/sdk/src/host/sessionmethods.ts#L1836-L1844)).
- The origin keeps the source chat, the turn and the selection ([`code://packages/sdk/src/host/sessionmethods.ts#L1846-L1857`](../../packages/sdk/src/host/sessionmethods.ts#L1846-L1857)).
- No code reads the selection back, so its text is not on the first prompt.
- The plugins' preamble is joined to the context ([`code://packages/sdk/src/host/sessionmethods.ts#L1896-L1900`](../../packages/sdk/src/host/sessionmethods.ts#L1896-L1900)).
- `initialize` advertises no `vscode.sideChatWithoutContext` ([`code://packages/sdk/src/host/handshake.ts#L575-L598`](../../packages/sdk/src/host/handshake.ts#L575-L598)).
- A search for `sideChatWithoutContext` in `packages` and `.project` finds nothing.
- Claude is the one agent that says it can start a side chat ([`code://packages/agent-claude/src/claude.ts#L517`](../../packages/agent-claude/src/claude.ts#L517)).

## Who writes

- `packages/sdk/src/host/sessionmethods.ts`: `beorn/main` changes 28 lines, none in the `sideChat` branch of `createChat`.
- `packages/sdk/src/host/sessionmethods.ts`: `host/20261124-0944-a-chat-runs-on-an-agent-of-its-own` and `host/20261124-0945-a-moved-chat-says-where-it-went` are built and wait for review.
- `packages/sdk/src/host/handshake.ts`: `beorn/main` changes 18 lines, and adds one key to the `_meta` block of `initialize`.
  A new flag there merges beside it.
- `packages/sdk/src/host/handshake.ts`: the planned `claude/20261128-2009-an-mcp-sign-in-follows-its-token`, `claude/20261130-2040-a-renewed-token-is-not-said-expired` and `claude/20261201-0359-a-token-reaches-a-server-that-did-not-ask` change `authenticate` only.

## The change

- `initialize` advertises `_meta['vscode.sideChatWithoutContext']: true` where an agent can start a side chat.
- `createChat` accepts `_meta['vscode.sideChatWithoutContext']` on a side chat.
- A value that is not a boolean is refused with `InvalidParams`, in VS Code's words.
- The flag on a chat that is not a side chat is refused the same way.
- With the flag, the side chat's first prompt carries no text from the source chat.
  It keeps the plugins' preamble.
- The chat keeps its origin, and the choice is kept with it across a restart.
