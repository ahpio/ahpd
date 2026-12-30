---
title: Check a session's connectors as MCP Apps from VS Code
plans:
  - plans/host/20261228-1104-a-session-serves-connectors-as-mcp-apps/plan.md
---

# Check a session's connectors as MCP Apps from VS Code

The branch `feat/connector-settings-file` serves each connector's settings file, and its tools over an `mcp://` channel, to every client.
A save of the file is the connector's update.
VS Code declares no `mcpApps`, and is served all the same.
You need the daemon with people, one connector of yours with a `write` action, and one with a `destructive` action.

## Set up

1. Start the daemon from the branch with your `config-dev.json`, as `DEVELOPER.md` says.
2. Open a session on the host from VS Code, in a folder.
3. Open the MCP Servers page.

## The path

1. See each connector with its path under its name, such as `/wpb`.
2. Open the path, which ends in `.json`. See the connector's settings under `servers` and its id: the title, the session default and the config, a secret as `{ "$secret": "<name>" }`, and no actions.
3. Sign in as a second person who may not read that connector, and read its path through ahpc. See `-32009`.

## The settings file

1. Open a connector's detail on the MCP Servers page, and click Edit Configuration. See the file open with the connector's entry selected.
2. See the MCP Servers list draw each connector by its title and account, as before, and not by its id.
3. Save the file unchanged. See `vault.json` keep its time and every secret, and the connector open.
4. Change `title` in the file, and save. See no conflict and no *file is newer* prompt, and the server's label change to the new title.
5. Open the file again. See the new title, and the connector still under its id.
6. Type a value into a secret field, and save. See the save refused, with a message that names the vault.
7. Put a secret of yours in the vault with `ahpd vault set user:<you>/<name>`, and write its reference in a secret field. Save, and see it taken.
8. Write a reference to another person's secret, and save. See the save refused, with the secret's name.
9. On a host connector, write a reference to a `user:` secret of yours, and save. See it refused: a host connector takes a `host:` secret alone.
10. Change the owner and write a reference the new owner may not read, and save. See the save refused, naming the new owner.
11. Delete a config field that is not required, and save. Open the file again, and see the field gone.
12. Delete a required config field, and save. See the save refused, with the field's name.
13. Run `ahpd connector update <id> --title <title>`. See the config kept.
14. Change `id` or `adapter`, and save. See the save refused, with a message that says why.
15. Sign in as a person who may read the connector and may not update it. Save a change, and see the save refused.

## The tools

1. Open the Tools list of a connector. See its action tools, and not *No tools*.
2. Switch the connector off in the session. See its tools leave, and the list say *No tools*.
3. Switch it on again. See the tools back.
4. Watch a connection subscribed to the session, through ahpc or a WebSocket client.
   Switch the connector off and on, edit its config so it offers fewer actions, and reload its plugin.
   See `notifications/tools/list_changed` with the channel after each.
5. Save the settings file unchanged, or change only its title. See no `notifications/tools/list_changed`.
6. With the Tools list of a connector open in VS Code, reload its plugin with one action fewer. VS Code re-lists only in an open MCP App, so the list may keep the old tools until the session is opened again.

## A session that is not running

1. Restart the daemon, and open a session from before the restart without sending it a message.
2. Open the Tools list of a connector. See its action tools.
3. Call a tool on the channel through ahpc. See it run, and see in `daemon.log` that no agent started.

## A call

1. Run a tool from an App's View, if a connector serves one; otherwise send `tools/call` on the channel through ahpc.
2. See the call wait on the approvals list in ahpw, as yours. Allow it and see the result.
3. Turn on Allow All in the session, and call the `write` action again. See it run with no question.
4. Call the `destructive` action. See it ask again.
5. Read the audit records. See `via: channel`, your id and the session.

## The note

1. Set `connectorCallNotes` to `true` in the root config.
2. Call a tool on the channel, then send a message. Ask the agent what it was told. See one line with the tool's name and no input.
