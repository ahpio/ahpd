---
title: A GitHub MCP server reaches every agent
created: 2026-12-01
refs:
  - git://da2af9b01 - ahpd main when the facts were checked
  - git://9f04a0193e28 - VS Code main when the facts were checked
  - "[briefs/a-machine-never-holds-the-git-token.md](a-machine-never-holds-the-git-token.md) - the forge token stays on the host side"
  - "[code://packages/sdk/src/vscoderootconfig.ts#L188-L194](../../packages/sdk/src/vscoderootconfig.ts#L188-L194) - `githubMcpServerEnabled`, declared, default `true`, read by nothing"
  - "[code://packages/sdk/src/host/rootservers.ts#L1-L10](../../packages/sdk/src/host/rootservers.ts#L1-L10) - the host's own MCP servers, narrowed per agent, with a header's vault secret read at session open"
  - "[code://packages/sdk/src/host/rootservers.ts#L76-L92](../../packages/sdk/src/host/rootservers.ts#L76-L92) - `rootServersFor`"
  - "[code://packages/sdk/src/host/spawn.ts#L1242-L1253](../../packages/sdk/src/host/spawn.ts#L1242-L1253) - a session's root servers, read for its owner and team"
  - "[code://packages/sdk/src/types/agent.ts#L425-L436](../../packages/sdk/src/types/agent.ts#L425-L436) - `mcpServers` on a start: Claude and ACP take them, pi and cofold ignore them"
  - "[code://packages/server/src/rootconfig.ts#L38](../../packages/server/src/rootconfig.ts#L38) - `mcpServers`, a daemon key"
  - "[code://packages/sdk/src/repo/github.ts#L10-L14](../../packages/sdk/src/repo/github.ts#L10-L14) - the resource a client lends a github.com token for"
  - "[code://packages/sdk/src/repo/github.ts#L66-L76](../../packages/sdk/src/repo/github.ts#L66-L76) - a token a client lent through `authenticate`, else `gh` on the host"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/claude/claudeAgentSession.ts#L474-L489 - the Claude session rebuilds its MCP servers when the key flips, the endpoint changes, or the token changes
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/claude/claudeAgentSession.ts#L888-L905 - `_isGitHubMcpServerEnabled` and `_getGitHubMcpServerConfiguration`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/claude/claudeAgentSession.ts#L970-L983 - the server is added when no configured server is already GitHub's, and when its customization is on
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/githubMcpServer.ts#L11-L99 - the server's name, its tools, its headers and its URL
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/common/githubEndpoints.ts#L81-L90 - the URL is `/mcp` on the Copilot API endpoint
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/codex/codexAgent.ts#L2905-L2921 - Codex gets the same server, with the MCP tokens a client lent
---

# A GitHub MCP server reaches every agent

Softov wants the host's GitHub MCP server behind `githubMcpServerEnabled` and the GitHub endpoint, offered to every agent, not only Claude (Softov, 2026-11-30).
VS Code's Claude and Codex get GitHub's remote MCP server from their host.
ahpd declares the key and reads nothing, so no ahpd agent gets the server.

## What others do

- VS Code's Claude session reads `githubMcpServerEnabled`. Any value but `false` is on.
- It reads the client's token for the Copilot resource. With no token, or with the key off, it adds no server.
- It asks the Copilot API for its endpoint with that token, and the server's URL is `/mcp` on that endpoint. The default endpoint is `https://api.githubcopilot.com`.
- The server is `github-mcp-server`, a remote server. Its headers are `X-MCP-Features` and `X-MCP-Tools`.
- `X-MCP-Tools` names six tools when `gh` is on the host's path, and adds 18 that `gh` covers when it is not.
- The server is added only when no configured server is GitHub's already, and when its customization is on.
- Since `08e8e8a57e08`, the session rebuilds its MCP servers only when the key flips, the endpoint changes, or the Copilot token changes.
- VS Code's Codex adds the same server, and gives it the MCP tokens a client lent.

## What ahpd has today

- `githubMcpServerEnabled` is declared, default `true`, and nothing reads it ([`code://packages/sdk/src/vscoderootconfig.ts#L188-L194`](../../packages/sdk/src/vscoderootconfig.ts#L188-L194)).
- The host's own MCP servers come from the daemon key `mcpServers`. An agent's record may narrow them, and a header may name a vault secret, read when the session opens ([`code://packages/sdk/src/host/rootservers.ts#L1-L10`](../../packages/sdk/src/host/rootservers.ts#L1-L10)).
- A secret is read for the session's owner and team ([`code://packages/sdk/src/host/spawn.ts#L1242-L1253`](../../packages/sdk/src/host/spawn.ts#L1242-L1253)).
- Claude declares the servers to its CLI, and an ACP agent gets them on `session/new`. pi and cofold ignore them ([`code://packages/sdk/src/types/agent.ts#L425-L436`](../../packages/sdk/src/types/agent.ts#L425-L436)).
- A client lends a github.com token through `authenticate` for `https://api.github.com/repos` ([`code://packages/sdk/src/repo/github.ts#L10-L14`](../../packages/sdk/src/repo/github.ts#L10-L14)). Without one, the host uses `gh` and its login ([`code://packages/sdk/src/repo/github.ts#L66-L76`](../../packages/sdk/src/repo/github.ts#L66-L76)).
- No code in `packages/*/src` names `api.githubcopilot.com` or `github-mcp-server`.

## Who writes

| Writer | Files | Effect of the change |
| --- | --- | --- |
| `beorn/main`, at `cffef3dff`, from `beorn/feat/39632-agent-pi-mcp-servers` | `packages/agent-pi`, `packages/sdk/src/types/agent.ts`, the vault | pi gets a Streamable HTTP MCP client and per-turn auth. pi then takes `mcpServers`. It changes 51 lines of `types/agent.ts`, so a change there may conflict. |
| `maycxc` union branches, from 2026-10-30 | `packages/agent-claude/src/session/query.ts` | Not merged, and a month older than this check. |
| Any branch or worktree at `da2af9b01` | `vscoderootconfig.ts`, `host/rootservers.ts`, `host/spawn.ts` | None changes them. |

## The change

- ahpd offers a GitHub MCP server behind `githubMcpServerEnabled` and the GitHub endpoint (Softov, 2026-11-30).
- It is offered to every agent: Claude, ACP, cofold and pi, not only Claude (Softov, 2026-11-30).
- `githubMcpServerEnabled` is on by default, as VS Code (Softov, 2026-12-01).
- The server's token comes from an MCP sign-in from the client, through AHP's `auth/required` (Softov, 2026-12-01).
  No machine keeps the token. [briefs/a-machine-never-holds-the-git-token.md](a-machine-never-holds-the-git-token.md) holds that rule.
- An agent with no MCP client of its own reaches the server through `@cofold/mcp-client`, extended as [pi-reaches-the-hosts-mcp-servers.md](pi-reaches-the-hosts-mcp-servers.md) says (Softov, 2026-12-01).

## Questions for the plan

- The plan must ask Softov whether the server goes into the host's `mcpServers` list, or is added for each agent.

## Open points

- Not checked: how VS Code's Claude passes the token to the server. Its server configuration has no `Authorization` header.
