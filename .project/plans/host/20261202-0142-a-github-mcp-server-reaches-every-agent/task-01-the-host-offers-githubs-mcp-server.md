---
title: The host offers GitHub's MCP server
status: todo
depends: []
layer: "sdk, docs"
refs:
  - "[code://packages/sdk/src/vscoderootconfig.ts#L185-L191](../../../../packages/sdk/src/vscoderootconfig.ts#L185-L191) - the key"
  - "[code://packages/sdk/src/host/root.ts#L425-L600](../../../../packages/sdk/src/host/root.ts#L425-L600) - the host's own root keys, where `githubMcpServerUrl` goes"
  - "[code://packages/sdk/src/host/spawn.ts#L1443-L1518](../../../../packages/sdk/src/host/spawn.ts#L1443-L1518) - the host's servers for one session, then the client plugins' over them"
  - "[code://packages/sdk/src/sessions/nested.ts#L1544-L1556](../../../../packages/sdk/src/sessions/nested.ts#L1544-L1556) - the root push to the host inside a machine"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/githubMcpServer.ts#L11-L84 - the name, the tools and the headers
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/codex/codexAgent.ts#L2911-L2933 - the check for a configured GitHub server
---

## Objective

While `githubMcpServerEnabled` is not `false` and no configured server is GitHub's, the host's servers hold `github-mcp-server`.
It is an `http` server at `githubMcpServerUrl` with VS Code's two `X-MCP-*` headers.
A session in a machine is not offered it.

## Files

- `CREATE: packages/sdk/src/host/githubmcp.ts` - the name, the tool lists, the headers, the URL, the `gh` check and the check for a configured GitHub server.
- `UPDATE: packages/sdk/src/host/spawn.ts:1443-1518` - the entry joins the host's servers before the record narrows them, and leaves when a client plugin's server has its URL.
- `UPDATE: packages/sdk/src/host/root.ts:425-600` - `githubMcpServerUrl` in `ROOT_CONFIG_SCHEMA`.
- `UPDATE: packages/sdk/src/vscoderootconfig.ts:1-60` - the comments name `githubMcpServerEnabled` among the keys this host acts on.
- `UPDATE: packages/sdk/src/sessions/nested.ts:1544-1556` - the host inside a machine is told `githubMcpServerEnabled: false`.
- `UPDATE: docs/sdk/AHP.md` - the two keys and the server.
- `UPDATE: docs/sdk/HOST.md` - the server among a session's MCP servers.
- `UPDATE: docs/updates/v0_17.md` - one line for the server and one for the URL key.
- `CREATE: packages/sdk/test/github-mcp-server.test.ts` - the cases in *Validation*.
- `UPDATE: packages/sdk/test/nested-proxy.test.ts` - the push to the host inside a machine.

## Steps

1. Record Softov's two answers of 2026-12-04 in *Answers*.
2. Write the name, the six and the further tool names, and the two headers, from VS Code's `githubMcpServer.ts`.
3. Look for `gh` on the host's `PATH` once, with `onPath` and VS Code's `findExecutable` rules, to choose the tool list.
4. Read `githubMcpServerUrl` from root config.
5. Use the default for a value that is not `https:` or loopback `http:`.
6. Compare server URLs as VS Code's `normalizeCodexMcpResourceUrl` does.
7. Add the entry to the host's servers in `spawn.ts`.
8. Leave it out when the key is `false` or a configured server has its name or its URL.
9. Remove the entry after `mcpFor` when a client plugin's server has its URL.
10. Push `githubMcpServerEnabled: false` to the host inside a machine before its create.
11. Declare `githubMcpServerUrl` in `ROOT_CONFIG_SCHEMA`.
12. Write the docs and the release notes.

## Validation

- `packages/sdk/test/github-mcp-server.test.ts`: the key absent or `true` hands the entry, and `false` hands nothing.
- The same file: a configured server of the same name or at the same URL keeps it out.
- The same file: a client plugin's server at the URL keeps it out.
- The same file: `X-MCP-Tools` names six tools with `gh` on `PATH`, and more without.
- The same file: `githubMcpServerUrl` moves the entry, and a value that is not `https:` leaves the default.
- The same file: a record that names other servers is not handed it.
- `packages/sdk/test/nested-proxy.test.ts`: the host pushes `githubMcpServerEnabled: false` to the host inside a machine.
- The sdk suite passes.

## Resume
