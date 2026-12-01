---
title: The rest of an MCP token's lifetime
created: 2026-12-01
refs:
  - git://da2af9b01 - the commit of ahpd the facts were checked at
  - git://f22959b41 - beorn's fork calls the backend's expiry on a targeted revoke
  - git://08ee423a2 - beorn's fork logs a bearer that a running turn keeps after a revoke, in his own token store
  - git://c52d49dc1 - beorn's fork bounds the pass-through's answer to its last byte, per server, and names the upstream
  - "[code://packages/sdk/src/host/handshake.ts#L966-L991](../../packages/sdk/src/host/handshake.ts#L966-L991) - the revoke: the token leaves the connection, and no backend is told"
  - "[code://packages/sdk/src/host/handshake.ts#L215-L238](../../packages/sdk/src/host/handshake.ts#L215-L238) - `expireToken`: an expiry calls `expiredOnServer`, and tells the client only when no chat took it"
  - "[code://packages/sdk/src/host/handshake.ts#L240-L262](../../packages/sdk/src/host/handshake.ts#L240-L262) - `expiredOnServer`: every chat of the target's session is asked to drop its copy"
  - "[code://packages/sdk/src/types/session.ts#L956-L968](../../packages/sdk/src/types/session.ts#L956-L968) - `Session.expired`: the backend takes the token away and draws `authRequired` with reason `expired`"
  - "[code://packages/agent-acp/src/session.ts#L416-L434](../../packages/agent-acp/src/session.ts#L416-L434) - agent-acp keeps a server's token in `serverTokens`, and `expired` deletes it"
  - "[code://packages/agent-claude/src/session/servers.ts#L885-L917](../../packages/agent-claude/src/session/servers.ts#L885-L917) - agent-claude's `expired` takes the `Authorization` header off and declares the servers again"
  - "[code://packages/sdk/src/tools/server.ts#L129-L148](../../packages/sdk/src/tools/server.ts#L129-L148) - `ProxyUpstream`: a URL, headers and the token hooks, and no name"
  - "[code://packages/sdk/src/tools/server.ts#L269-L383](../../packages/sdk/src/tools/server.ts#L269-L383) - `forward`: the bound stops at the answer's headers, and a failure says \"The upstream MCP server\""
  - "[code://packages/sdk/src/tools/server.ts#L670-L678](../../packages/sdk/src/tools/server.ts#L670-L678) - a pass-through's bound is `clientToolTimeoutMs`, ten minutes when unset"
  - "[code://packages/agent-acp/src/session/opening.ts#L278-L299](../../packages/agent-acp/src/session/opening.ts#L278-L299) - `proxyOf` opens a pass-through and knows the server's name, which it does not pass"
  - "[code://packages/sdk/src/agents/channel.ts#L505-L517](../../packages/sdk/src/agents/channel.ts#L505-L517) - `serverNamesOf` keeps the names in a stored list and drops anything else"
  - "[code://packages/sdk/src/agents/channel.ts#L901-L909](../../packages/sdk/src/agents/channel.ts#L901-L909) - a put refuses a list that holds a value that is not a name"
  - "[code://packages/sdk/src/host/rootservers.ts#L76-L92](../../packages/sdk/src/host/rootservers.ts#L76-L92) - `rootServersFor` reads `$secret` in an `http` server's headers and passes a `stdio` server as it is"
  - "[code://packages/server/src/commands/options.ts#L373-L394](../../packages/server/src/commands/options.ts#L373-L394) - `mcpServerSchema`: a header may be `{ \"$secret\": ... }`, an `env` value only a string"
  - https://github.com/microsoft/agent-host-protocol/blob/v1.1.0/docs/specification/authentication.md#L117 - an empty `token` revokes the credential, limited to `target` when one is given
  - https://github.com/microsoft/agent-host-protocol/blob/v1.1.0/docs/specification/authentication.md#L246 - reason `expired` covers a token that expired or was revoked
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostAuthenticationService.ts#L271-L302 - VS Code hands every authenticate, a revoke included, to the providers' `handleAuthenticationToken`
  - "https://modelcontextprotocol.io/specification/2025-06-18/basic/lifecycle#timeouts - MCP: a sender times out every request, and keeps a maximum even when progress resets the clock"
---

# The rest of an MCP token's lifetime

A client's token for one MCP server must stop reaching that server when the client takes it back.
A call through the host must end when the server stops answering.
beorn's fork found two gaps in that lifetime, and beorn named two small gaps on PR #514.
The goal has three parts.
A revoke reaches the backend.
The pass-through ends a call whose answer stalls, and names the server.
A record's server list and a `stdio` server's secrets follow the rules the rest of the config has.

## What others do

- AHP says an empty `token` revokes the credential, limited to `target` when one is given.
  The reason `expired` covers a token that expired or was revoked.
- VS Code hands every `authenticate` to its providers' `handleAuthenticationToken`, a revoke included, so a provider clears its own copy.
- beorn's fork calls the backend's expiry on a targeted revoke that took a token (`git://f22959b41`).
  `git://08ee423a2` logs a running turn's bearer that a revoke cannot reach, in a token store that ahpd does not have.
- beorn's fork bounds the pass-through until the answer's last byte (`git://c52d49dc1`).
  The bound is 30 s by default, set per server as `answerBudgetMs`, and 0 is no bound.
  An event stream restarts the bound at each event, and a `GET` stream has no bound past its headers.
  The refusal names the server, by its URL host when it has no name.
- MCP says a sender times out every request it sends.
  Progress may reset the clock, and a maximum still holds.

## What ahpd has today

- A revoke deletes the token from the connection and logs it, and tells no backend ([`code://packages/sdk/src/host/handshake.ts`](../../packages/sdk/src/host/handshake.ts#L966-L991)).
- An expiry calls `expiredOnServer`, which asks every chat of the target's session to drop its copy ([`code://packages/sdk/src/host/handshake.ts`](../../packages/sdk/src/host/handshake.ts#L215-L238), [`code://packages/sdk/src/host/handshake.ts`](../../packages/sdk/src/host/handshake.ts#L240-L262)).
  The backend then draws the server's `authRequired` with reason `expired` ([`code://packages/sdk/src/types/session.ts`](../../packages/sdk/src/types/session.ts#L956-L968)).
- agent-acp keeps a targeted token in `serverTokens` and sends it upstream on every request ([`code://packages/agent-acp/src/session.ts`](../../packages/agent-acp/src/session.ts#L416-L434)).
  After a revoke it keeps sending the token, because only `expired` deletes it.
- agent-claude keeps the token as the server's `Authorization` header, and only `expired` removes it ([`code://packages/agent-claude/src/session/servers.ts`](../../packages/agent-claude/src/session/servers.ts#L885-L917)).
- PR #553 bounds a pass-through call until the upstream's answer headers, by `clientToolTimeoutMs` ([`code://packages/sdk/src/tools/server.ts`](../../packages/sdk/src/tools/server.ts#L269-L383)).
  The bound is ten minutes when unset ([`code://packages/sdk/src/tools/server.ts`](../../packages/sdk/src/tools/server.ts#L670-L678)).
  A body that stalls after its headers holds the call until the agent's own MCP client gives up.
- A pass-through has no name ([`code://packages/sdk/src/tools/server.ts`](../../packages/sdk/src/tools/server.ts#L129-L148)).
  Its failures say "The upstream MCP server", though agent-acp's `proxyOf` knows the name ([`code://packages/agent-acp/src/session/opening.ts`](../../packages/agent-acp/src/session/opening.ts#L278-L299)).
- A put refuses a record whose `mcpServers` holds anything but names ([`code://packages/sdk/src/agents/channel.ts`](../../packages/sdk/src/agents/channel.ts#L901-L909)).
  A stored list written by hand is read in two ways.
  A value that is not a list offers no server, and a list keeps its names and drops the rest ([`code://packages/sdk/src/agents/channel.ts`](../../packages/sdk/src/agents/channel.ts#L505-L517)).
- A host server's header may be `{ "$secret": "<name>" }`, read when a session opens ([`code://packages/sdk/src/host/rootservers.ts`](../../packages/sdk/src/host/rootservers.ts#L76-L92)).
  A `stdio` server's `env` takes only strings, so a `$secret` there fails the schema and the server is skipped with a warning ([`code://packages/server/src/commands/options.ts`](../../packages/server/src/commands/options.ts#L373-L394)).

## Who writes

- beorn's fork carries `git://f22959b41`, `git://08ee423a2` and `git://c52d49dc1`.
  His `c52d49dc1` was written before #553 and changes `forward` as it was then.
- No open PR and no other worktree changes `handshake.ts`, `tools/server.ts`, `agents/channel.ts` or `rootservers.ts`.
- The brief [pi-reaches-the-hosts-mcp-servers.md](pi-reaches-the-hosts-mcp-servers.md) gives pi `authenticated` and `expired` for the host's servers, so a revoke reaches pi through the same call.

## The change

- A targeted revoke that took a token calls `expiredOnServer` for its target.
  The backend drops its copy and draws the server as `authRequired`, reason `expired`.
  A revoke with no target tells no backend, as today.
- The pass-through's bound runs until the answer's last byte for a request that carries a body.
  A `GET` stream keeps no bound past its headers.
- `ProxyUpstream` takes the server's name, and agent-acp passes it.
- A call that runs out of time gets a JSON-RPC error.
  The error names the server, or its URL host when it has no name.
- A stored `mcpServers` list that holds anything but names offers no server, as a value that is not a list does.
- A `stdio` server's `env` value may be `{ "$secret": "<name>" }`.
  It is checked and read as a header's secret is, when the session opens.

## Questions for the plan

- The plan must ask Softov whether each server gets its own limit on an answer, or only `clientToolTimeoutMs` applies.
- The plan must ask Softov whether the limit on an event stream restarts on each event, and whether it has a maximum.

## Open points

- Whether agent-claude's `expired` takes a revoked token for a server it never marked as signed in.
  It answers false when the resource differs from the one it published.
- Whether a JSON answer bounded to its last byte can still stream to the agent.
  beorn's fork reads it whole first.
