---
title: Check a session's connector switches from VS Code
plans:
  - plans/host/20261227-0504-a-connector-is-switched-in-a-session/plan.md
  - plans/host/20261227-0727-a-model-tells-its-connectors-apart/plan.md
---

# Check a session's connector switches from VS Code

The branch `feat/connector-mcp-servers` lists each connector a session's owner may read on VS Code's MCP Servers page, with a switch.
You need two people on the daemon, and at least two connectors: one of yours, and one of the other person's.

## Set up

1. Start the daemon from the branch with your `config-dev.json`, as `DEVELOPER.md` says.
2. Make one connector owned by you, with a title, and one owned by a second person who is not on your team.
3. Make a third connector of the host's with `sessionDefault` set to `off` through `x-ahpd/connectors/put`.

## The list

1. Open a session on the host from VS Code, in a folder.
2. Open the MCP Servers page. See your connector and the host's, each named "title (Connector)", and not the second person's.
3. See your connector switched on, and the host's `off` one switched off.
4. Ask the agent which tools it has. See the adapter's action tools for your connector, and none for the one that is off.

## The switch

1. Switch your connector off for this session. Ask the agent again. See its tools gone.
2. Switch it on. See them back.
3. Switch the host's `off` connector on for the folder. Open a second session in the same folder. See it on there.
4. Switch it off for every session. Open a session in another folder. See it off there.

## Another person

1. Sign in as the second person in another window, and open a session.
2. See their connector and the host's on its MCP Servers page, and not yours.

## The note

1. Set `connectorSwitchNotes` to `true` in the root config from VS Code or ahpw.
2. Switch a connector off in a session, then send a message. Ask the agent what it was told. See one line that names the connector.

## Three numbers

1. Switch on three WhatsApp connectors in one session, one of them the business number ending 6777.
2. Switch one of them off on its connector row, so it is not open.
3. See each number beside its title on the MCP Servers page.
4. Ask the agent to send a message from the number ending 6777. See it pick the right alias without reading stored messages.
5. Ask the agent to call `list_connectors`. See each alias with its account, and the one that is off as `switched off`.
