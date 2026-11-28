---
title: An agent record names its MCP servers
created: 2026-11-28
refs:
  - git://6e9bf9a94 - main when the facts were checked
  - "[code://packages/sdk/src/host/spawn.ts#L1263](../../packages/sdk/src/host/spawn.ts#L1263) - `ctx.mcpFor`, the root `mcpServers` with the session's client plugins' servers, handed to every session it starts"
  - "[code://packages/sdk/src/types/agent.ts#L419-L441](../../packages/sdk/src/types/agent.ts#L419-L441) - `Start.mcpServers`, what a backend is handed"
  - "[code://packages/server/src/commands/options.ts#L357-L380](../../packages/server/src/commands/options.ts#L357-L380) - one root `mcpServers` entry, whose headers are plain strings"
  - https://code.visualstudio.com/docs/copilot/customization/custom-agents - VS Code's custom agents, whose `tools` list names the MCP servers and tools an agent gets
---

# An agent record names its MCP servers

An agent record says which of the host's MCP servers its sessions get.
Today every server in the root `mcpServers` reaches every session of every agent.
So a server meant for one agent, such as one that writes to an issue tracker, reaches all of them.
The goal: a record may list the names of the servers it gets, and a record that lists none gets every server, as today.

## What others do

VS Code's custom agents name the tools they get in their `tools` list, an MCP server's tools among them.
An agent sees only what it names.

## What ahpd has today

- The host hands each session it starts the root `mcpServers` with its client plugins' servers (`ctx.mcpFor`, `spawn.ts:1263`), for every backend.
- An agent record has no field that narrows it.
- A root `mcpServers` entry's headers are plain strings, marked `writeOnly` (`options.ts:376`), so a token in a header is written in the config file. An ACP agent record's `env` may read a value from the vault with `{ "$secret": "<scope>:<name>" }`.

## Who writes

No open PR on ahpio/ahpd and no other session's worktree changes `spawn.ts`, `types/agent.ts` or `options.ts` at 6e9bf9a94.

## The change

- An agent record may carry `mcpServers`: a list of names from the root `mcpServers`.
- With the list, its sessions get exactly those servers, on create, load and resume. An empty list gives none.
- Without the list, its sessions get every server, as today, so every record written before this keeps its servers.
- A name the root config does not have fails the session, and the error names the record and the server.
- The host narrows the map before it hands it to the backend, so every backend gets the same narrowing.
- The list narrows the root servers only. A client plugin's servers still reach the session, because the client chose them. (defaulted: a client's plugin is the client's own choice)
- A root `mcpServers` header may name a vault value with `{ "$secret": "<scope>:<name>" }`, read when the session opens, as a record's `env` is. The value is never written to a file or a log line.
