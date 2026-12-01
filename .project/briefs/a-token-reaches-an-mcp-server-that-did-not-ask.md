---
title: A token reaches an MCP server that did not ask
created: 2026-12-01
refs:
  - git://b2ee9de6f - the commit of this repository the facts were checked at
  - "[code://packages/sdk/src/host/handshake.ts#L283-L299](../../packages/sdk/src/host/handshake.ts#L283-L299) - `targetOf`: a token's `target` names an MCP server listed in an existing session"
  - "[code://packages/sdk/src/host/handshake.ts#L953-L956](../../packages/sdk/src/host/handshake.ts#L953-L956) - a targeted token goes to every chat of its session"
  - "[code://packages/agent-claude/src/session/servers.ts#L816-L822](../../packages/agent-claude/src/session/servers.ts#L816-L822) - agent-claude takes a token only for a server that waits or that a token signed in"
  - "[code://packages/agent-claude/src/session.ts#L203-L214](../../packages/agent-claude/src/session.ts#L203-L214) - the CLI starts at the session's open, or at its first send when the record's `cliStart` is `send`"
  - "[code://packages/agent-claude/src/session/servers.ts#L551-L569](../../packages/agent-claude/src/session/servers.ts#L551-L569) - until a CLI answers, the session lists only the servers a settings file declares"
  - "[code://packages/agent-acp/src/session.ts#L416-L423](../../packages/agent-acp/src/session.ts#L416-L423) - agent-acp takes a token for any server it proxies, asked or not"
  - https://github.com/microsoft/vscode/blob/e646868227c/src/vs/platform/agentHost/node/agentHostAuthenticationService.ts#L95-L240 - VS Code's host keeps each token and replays it to a provider that comes later
  - https://github.com/ahpio/ahpd/issues/287 - the review thread, where `requiresClientToken` was "not taken"
---

# A token reaches an MCP server that did not ask

beorn's Hightea tools server answers `initialize` and `tools/list` with 200, and asks for the person's token only on `tools/call`. Hightea has the token before the first message, and sends it with `authenticate`, aimed at that server. The agent-claude backend drops it, so the first tool call fails with a 401 and nobody is there to sign in. The fork carries `requiresClientToken` for this. The goal: a token aimed at one MCP server reaches that server, whether or not the server asked for a sign-in. The server uses it from its next connect or call, and the fork drops `requiresClientToken`.

## What others do

VS Code's host, at `e646868227c`, keeps every token it is given under its resource and scopes. It hands the token to each provider that protects that resource, and replays the kept tokens to a provider that starts later. The protocol bundled at that commit has no `target` on `authenticate`, so VS Code aims a token at a resource, not at one server.

## What ahpd has today

- The host takes an `authenticate` whose `target` names an MCP server listed in an existing session. It refuses a target that names no listed server ([`code://packages/sdk/src/host/handshake.ts`](../../packages/sdk/src/host/handshake.ts#L283-L299)).
- A targeted token goes to every chat of the session through `authenticated(resource, token, server)` ([`code://packages/sdk/src/host/handshake.ts`](../../packages/sdk/src/host/handshake.ts#L1099)).
- agent-acp takes the token for any server it proxies, asked or not. Its proxy sends the token from the next request on ([`code://packages/agent-acp/src/session.ts`](../../packages/agent-acp/src/session.ts#L416-L423)).
- agent-claude takes a token only for a server that waits for a sign-in, or that a token signed in before. The token's `resource` must also be the one the server published when it asked ([`code://packages/agent-claude/src/session/servers.ts`](../../packages/agent-claude/src/session/servers.ts#L816-L822)). A server that answered its connect with 200 is in neither list, so its token is dropped.
- agent-claude also returns `false` while it has no CLI query. The CLI starts when the session opens, or at its first send when the record's `cliStart` is `send` ([`code://packages/agent-claude/src/session.ts`](../../packages/agent-claude/src/session.ts#L203-L214)).
- Until a CLI answers, the session lists only the MCP servers a settings file declares ([`code://packages/agent-claude/src/session/servers.ts`](../../packages/agent-claude/src/session/servers.ts#L551-L569)). A server that the record or the host's `mcpServers` declares is listed once the CLI answers. Before that, `targetOf` refuses a token aimed at it.

## Who writes

- `packages/agent-claude/src/session/servers.ts` was last changed by the MCP token renewal and expiry plans, #513 and #520, both merged.
- No open PR on `ahpio/ahpd` touches these files at `b2ee9de6f`.
- beorn's fork carries `requiresClientToken` on agent-claude. The change replaces it, and the fork drops it after the release that has the change.

## The change

- In agent-claude, the server a token names takes it, whatever the server's state and the token's `resource`. The server gets the `Authorization` header and reconnects with it.
- Before a CLI answers, the session also lists the MCP servers its CLI will start with. `targetOf` then takes a token aimed at one of them.
- A token that arrives before the CLI starts is kept, and the CLI starts with the header on that server.
- A server that took a token this way is kept as signed in, so its expiry and renewal work as they do today.
- agent-acp keeps its behaviour.
- The host's `targetOf` keeps its check that the server is listed in the session.

