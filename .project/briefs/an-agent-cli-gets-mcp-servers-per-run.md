---
title: An agent CLI gets the host's MCP servers for one run
created: 2026-12-26
refs:
  - git://05d2d6beb - the commit of ahpd the facts were checked at
  - "[code://packages/agent-acp/src/session/opening.ts#L339-L401](../../packages/agent-acp/src/session/opening.ts#L339-L401) - `serversFor`: an ACP agent gets the session's servers on `session/new`"
  - "[code://packages/agent-claude/src/claude.ts#L882-L885](../../packages/agent-claude/src/claude.ts#L882-L885) - Claude gets them in the SDK's `mcpServers`"
  - "[code://packages/agent-acp/src/presets.ts#L102-L107](../../packages/agent-acp/src/presets.ts#L102-L107) - `ownServers`, the servers an agent starts by itself"
  - "[code://packages/agent-acp/src/presets.ts#L195](../../packages/agent-acp/src/presets.ts#L195) - a machine seeds an agent's config files read-only, and no code writes servers into them"
  - "[code://packages/sdk/src/tools/server.ts#L127-L139](../../packages/sdk/src/tools/server.ts#L127-L139) - the proxy's URL and token, which keep an HTTP server's headers on the host"
  - file:///github/externals/orca/src/main/mcp-servers/terminal/terminal-mcp-adapters.ts - Orca's per-run adapters, `ADAPTERS` at line 186, read at `137019ab`
  - file:///github/externals/orca/src/main/mcp-servers/agent-files/mcp-agent-file-sync.ts - Orca's entries in an agent's own file, written with consent
  - file:///github/externals/orca/src/shared/mcp-servers/mcp-servers.ts - `MCP_FILE_AGENTS` at line 73, the agents that read servers only from their own file
  - file:///github/ahp-review/server/orca/harnesses.md - how Orca's terminal and chat modes deliver MCP servers
---

# An agent CLI gets the host's MCP servers for one run

Softov wants something like Orca's MCP delivery per run.
Orca gives its MCP servers to an agent CLI for one launch, through that CLI's own flags or variables.
Where the CLI allows it, Orca never edits the agent's config.
The goal is the same for an agent CLI that ahpd starts outside ACP and the SDKs.
An example is a CLI a person runs in a host terminal or in a machine.

## What others do

Orca has one adapter per agent in `ADAPTERS`. Each adapter turns the host's servers into that agent's launch arguments for one run.

| Agent | Per run |
| --- | --- |
| Codex | `-c mcp_servers.<name>.*` overrides, the token named by `bearer_token_env_var` |
| Claude Code | a 0600 file given as `--mcp-config=<path>` |
| OpenCode | merged into the inline `OPENCODE_CONFIG_CONTENT` |
| Copilot | `--additional-mcp-config @file` |
| Pi | an `--extension` file |
| Gemini CLI | none |

Cursor, Droid, Grok and Antigravity read servers only from their own file, which `MCP_FILE_AGENTS` lists. Orca writes an `orca mcp connect` bridge entry into that file once the person agrees, and keeps it in step.
A server with saved credentials becomes a relay URL with a token in an environment variable.
No secret is in an argument or a file.
OpenBot uses the same idea for OpenCode in its structured mode: it passes the whole config in `OPENCODE_CONFIG_CONTENT`.

## What ahpd has today

- ahpd's agents get their servers per session already. ACP agents get them on `session/new`, Claude in the SDK's `mcpServers`, pi and cofold through `@cofold/mcp-client` in the daemon.
- `ownServers` leaves out a server the agent starts itself, such as Copilot's GitHub server.
- No code writes servers into an agent's own config file. A machine seeds those files read-only.
- An HTTP server reaches an ACP agent through the host's proxy, so its headers stay on the host.
- Nothing gives the host's servers to an agent CLI that a person runs by hand in a host terminal or in a machine. (unverified: whether a machine's terminal sees the host's servers another way)

## Who writes

- A new module of per-agent adapters, probably beside the presets in `packages/agent-acp/src/presets.ts` or in `packages/sdk/src/machines/agents.ts`, where `knownAgents` names each CLI.
- The `container/05` plans, which build what a machine runs and seed its config files.
- The terminal plans in `host/100`, which approve terminal commands by rule. An agent CLI started with extra arguments is a command they see.

## The change

- Each known agent row can name how its CLI takes MCP servers for one run: an argument, a file argument or a variable.
- When the host starts an agent CLI in a terminal or a machine, it adds the session's servers through that row. An HTTP server goes as a proxy URL with a token.
- A token goes in an environment variable, never in an argument.
- An agent that reads servers only from its own file gets nothing written, unless a setting allows a bridge entry in that file.

## Open points

- Which runs need this? A CLI a person starts in a host terminal, an agent CLI in a machine, or an ACP agent that ignores `session/new` servers?
- Should ahpd ever write into an agent's own config file, as Orca does with consent?
- Does this wait on [stdio-mcp-servers-are-served-over-http](stdio-mcp-servers-are-served-over-http.md), so a stdio server also reaches the CLI as an HTTP URL?
