---
title: A session not run lists its MCP servers
domain: host
status: built
priority: medium
created: 2026-12-27
revalidated: 2026-12-27
refs:
  - "[code://packages/sdk/src/host/spawn.ts#L280-L341](../../../../packages/sdk/src/host/spawn.ts#L280-L341) - `hostServersOf`, shared with the start, and `unstartedMcpServers`"
  - "[code://packages/sdk/src/host/spawn.ts#L1549-L1627](../../../../packages/sdk/src/host/spawn.ts#L1549-L1627) - the start hands a session its servers: `rootServersFor`, `mcpFor`, `withoutSecondGitHubMcpServer`"
  - "[code://packages/sdk/src/host.ts#L1342-L1359](../../../../packages/sdk/src/host.ts#L1342-L1359) - `laid`, a session's customizations as a client reads them"
  - "[code://packages/sdk/src/host/snapshots.ts#L811](../../../../packages/sdk/src/host/snapshots.ts#L811) - a session from the catalogue opens with what its backend offers"
  - "[code://packages/sdk/src/tools/mcpserver.ts#L22-L29](../../../../packages/sdk/src/tools/mcpserver.ts#L22-L29) - `mcpServerCustomization`, the id each backend gives a server"
  - "[code://packages/agent-claude/src/session/servers.ts#L614-L665](../../../../packages/agent-claude/src/session/servers.ts#L614-L665) - Claude lists a handed server as stopped before its CLI starts, under `claude-internal:/mcp/<name>`"
  - https://github.com/microsoft/vscode/blob/f5b2b95fc58245ca7c5f0b3f99eca15ae33e18fe/src/vs/platform/agentHost/node/agentService.ts#L16443-L16478 - VS Code's host asks the agent for a restored session's customizations before anything runs
  - https://github.com/microsoft/vscode/blob/f5b2b95fc58245ca7c5f0b3f99eca15ae33e18fe/src/vs/platform/agentHost/node/copilot/sessionCustomizationDiscovery.ts#L1230-L1238 - a server nothing started is `stopped`
---

## Goal

A session opened after a restart, which has not run since, lists the MCP servers it will be handed.
Before this change, the GitHub server and the host's own servers showed only after the session ran.
Each server is listed as `stopped`, under the id its backend reports it by.
The backend's own report replaces the rows once the session runs.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `45a5f32ad`.

### Searches performed

- `rg "mcpServerCustomization\(" packages/*/src` - each backend publishes a handed server under its own internal URI: `claude-internal:`, `acp-internal:`, `pi-internal:`, `cofold-internal:`.
- `rg "laidCustomizations" packages/sdk/src` - a snapshot, a start and every `session/customizationsChanged` go through `laid`.
- `rg "stopped" /github/ahpw/src/resources/sessions/McpView.tsx` - ahpw draws a `stopped` server with its state and a Start button.

### Runtime path

```
subscribe to a session not running -> snapshots.ts: laidCustomizations(probe's list)
-> laid -> unstartedMcpServers: the servers a start would hand, as stopped rows
-> withEntries lays the session's, folder's and global decisions on them -> the client draws them
first send -> spawn -> the backend reports -> laid with a lead: no rows of the host's
```

### Gaps

- The host could not know the id a backend gives a server, because each backend names its own URI.
- Not found: a test of a restored session's MCP servers before its run - searched `githubMcpServerEnabled`, `customizations` in `packages/sdk/test`.

## Answers

| What | Source | Task |
| --- | --- | --- |
| When a session is opened, the host lists the MCP servers it would hand the agent (the GitHub server, root servers, plugin servers), marked as not started, and the running backend's report replaces them once the session runs. The GitHub sign-in prompt still comes only when the agent first uses the server | Softov, 2026-12-27: "build the fix" | 01 |
| Not started is the protocol's `stopped` state | (defaulted: VS Code's agents and Claude's provisional list use `stopped` for a server nothing started) | 01 |
| A backend names the URI of each row with the optional `Agent.mcpServerUri(name)`; a backend without it lists none before the run | (defaulted: each backend picks its own URI, and only the backend knows it) | 01 |
| The rows come after the backend's half and before the backend's order hook | (defaulted: every backend lists its servers last; keeps the change to `laid` to one line) | 01 |
| A server the backend already reports by name is not listed twice | (defaulted: the backend's row is the one a client targets) | 01 |
| A bare session, and a session that runs nested in a machine, list none | [code://packages/sdk/src/host/spawn.ts#L1549](../../../../packages/sdk/src/host/spawn.ts#L1549) | 01 |

## Proposed architecture

- **Data flow** - `hostServersOf` reads GitHub's server, the host's map and the record's names; the start reads their secrets, the listing reads only the names.
- **State flow** - the rows exist only in the laid list; the backend's report replaces them once a lead runs.
- **Layer responsibilities** - sdk: which servers, and when to list them · each backend: the URI of each row.
- **Source-of-truth files** - [`code://packages/sdk/src/host/spawn.ts`](../../../../packages/sdk/src/host/spawn.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - servers listed before the run](task-01-servers-listed-before-the-run.md) | done | - |

## Risks and tradeoffs

- A Claude settings file can declare a server of the same name. The CLI then lists it under the file's URI, so the row moves to that id.
- A Claude stdio server whose `cwd` is not the session's folder is listed, and the CLI leaves it out once it runs.

## Resume state

- **Done so far:** task 01, 2026-12-27.
- **Next action:** none.
- **Open questions:** none.
- **Watch out for:** `laid` runs on every `session/customizationsChanged`; the rows must stay empty once a lead runs.

## Final verification checklist

- [x] `pnpm build` and `pnpm typecheck` pass.
- [x] `packages/sdk/test/unstarted-mcp-servers.test.ts` passes.
- [x] `pnpm test` passes.
