---
title: Check a session's connectors as MCP Apps from VS Code
plans:
  - plans/host/20261228-1104-a-session-serves-connectors-as-mcp-apps/plan.md
---

# Check a session's connectors as MCP Apps from VS Code

The branch `feat/connector-mcp-channel` serves each connector's page and its tools over an `mcp://` channel.
You need the daemon with people, one connector of yours with a `write` action, and one with a `destructive` action.

## Set up

1. Start the daemon from the branch with your `config-dev.json`, as `DEVELOPER.md` says.
2. Open a session on the host from VS Code, in a folder.
3. Open the MCP Servers page.

## The path

1. See each connector with its path under its name, such as `/wpb`.
2. Open the path. See a page with the adapter, the account, the state and the actions.
3. Sign in as a second person who may not read that connector, and read its path through ahpc. See `-32009`.

## The tools

1. Open the Tools list of a connector. See its action tools, and not *No tools*.
2. Switch the connector off in the session. See its tools leave, and the list say *No tools*.
3. Switch it on again. See the tools back.

## A call

1. Run a tool from an App's View, if a connector serves one; otherwise send `tools/call` on the channel through ahpc.
2. See the call wait on the approvals list in ahpw, as yours. Allow it and see the result.
3. Turn on Allow All in the session, and call the `write` action again. See it run with no question.
4. Call the `destructive` action. See it ask again.
5. Read the audit records. See `via: channel`, your id and the session.

## The note

1. Set `connectorCallNotes` to `true` in the root config.
2. Call a tool on the channel, then send a message. Ask the agent what it was told. See one line with the tool's name and no input.
