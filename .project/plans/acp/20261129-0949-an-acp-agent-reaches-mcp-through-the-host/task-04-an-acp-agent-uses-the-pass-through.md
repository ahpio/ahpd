---
title: An ACP agent uses the pass-through
status: todo
depends: [task-03-the-tools-listener-has-a-pass-through.md]
layer: "agent-acp"
refs:
  - git://41bf02a30 - beorn's fork: agent-acp hands the pass-through, and takes renewals and expiries
  - git://83c7da1b4 - beorn's fork: each configured server is an `mcpServer` customization
  - "[code://packages/agent-acp/src/session/opening.ts#L126-L150](../../../../packages/agent-acp/src/session/opening.ts#L126-L150) - `serversFor`"
  - "[code://packages/sdk/src/types/session.ts#L954-L968](../../../../packages/sdk/src/types/session.ts#L954-L968) - `authenticated` and `expired`"
---

## Objective

An ACP session hands its agent each configured HTTP MCP server as the host's pass-through.
It takes `authenticated` and `expired`, and publishes each server as an `mcpServer` customization.

## Files

- `UPDATE: packages/agent-acp/src/session/opening.ts:126-150` - `serversFor` hands the pass-through's URL and token for each HTTP server, and the server direct where the daemon cannot be reached.
- `UPDATE: packages/agent-acp/src/session.ts` - `authenticated` and `expired`.
- `UPDATE: packages/agent-acp/src/session/context.ts` - the proxies and their servers, per session.
- `UPDATE: packages/agent-acp/src/session/handlers.ts` - the customizations, through the shared builder.
- `CREATE: packages/agent-acp/test/agent-acp-token-proxy.test.ts` - beorn's renewal and expiry cases.
- `CREATE: packages/agent-acp/test/agent-acp-targeted-token.test.ts` - beorn's customization and targeted-token cases.
- `UPDATE: packages/agent-acp/README.md` - what an ACP agent gets for a configured MCP server.
- `UPDATE: docs/updates/v0_16.md` - one line in the newest section, under ACP.

## Steps

1. Read `git show 41bf02a30 83c7da1b4` in `/github/ahpd`.
2. Open a pass-through for each configured HTTP server, and hand the agent its URL and token.
3. Hand the server direct where the machine cannot reach the daemon, and log that a renewal will not reach it.
4. Keep the host's own `host` server as it is.
5. Take `authenticated`, and set the token on the server's pass-through.
6. Take `expired`, drop the token, and move the server to `authRequired` with reason `expired`.
7. Move a server whose upstream answered 401 or 403 to `authRequired`, with its metadata read once.
8. Publish each configured server as a customization with a stable id, `starting` until the open answers and `ready` after.
9. Copy beorn's cases onto ahpd's fixtures.

## Validation

- `agent-acp-token-proxy.test.ts`: a renewal reaches the stub server on the next request.
- `agent-acp-token-proxy.test.ts`: an expiry stops the token, and the server reads `expired`.
- `agent-acp-targeted-token.test.ts`: the session takes a targeted token for a configured server, and does not answer -32602.
- The sdk, agent-acp and agent-claude suites pass through the test queue.

## Resume
