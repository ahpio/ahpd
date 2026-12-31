---
title: Host tools
status: current
covers:
  - packages/sdk/src/tools/**
  - packages/sdk/src/types/computers.ts
  - packages/sdk/src/utils/timing.ts
  - packages/sdk/src/host/tooling.ts
  - packages/sdk/src/connectors/actions.ts
  - packages/sdk/src/connectors/bindings.ts
decisions:
  - decisions/the-host-puts-each-tool-question-and-keeps-the-sessions-answer.md
refs:
  - "[code://packages/sdk/src/types/host.ts#L676-L728](../../packages/sdk/src/types/host.ts#L676-L728) - `HostTool`, with `effects`, `instruction`, `forSession` and `deferLoading`"
  - "[code://packages/sdk/src/types/agent.ts#L60-L69](../../packages/sdk/src/types/agent.ts#L60-L69) - `ToolEffects`"
  - "[code://packages/server/src/commands/options.ts#L485-L489](../../packages/server/src/commands/options.ts#L485-L489) - the daemon's `advancedTools` key, an alias of the computer plugin's `tools` for 0.17"
  - "[code://packages/computer/src/tools.ts#L69](../../packages/computer/src/tools.ts#L69) - a computer tool, behind the plugin option `tools`"
  - "[code://packages/sdk/src/tools/index.ts#L5-L30](../../packages/sdk/src/tools/index.ts#L5-L30) - `hostTools`, the tools this package gives every session"
  - "[code://packages/sdk/src/tools/artifacts.ts#L125-L148](../../packages/sdk/src/tools/artifacts.ts#L125-L148) - `recordArtifact`, add, promote or already recorded"
  - "[code://packages/sdk/src/tools/artifacts.ts#L205-L222](../../packages/sdk/src/tools/artifacts.ts#L205-L222) - the answer of `add_artifact_or_reference`"
  - "[code://packages/sdk/src/host/facts.ts#L459-L490](../../packages/sdk/src/host/facts.ts#L459-L490) - `recordPullRequest`, the artifact a pull request operation leaves"
  - "[code://packages/sdk/src/host/resourcemethods.ts#L360-L368](../../packages/sdk/src/host/resourcemethods.ts#L360-L368) - where an operation result records its pull request"
  - "[code://packages/sdk/src/utils/timing.ts#L1-L58](../../packages/sdk/src/utils/timing.ts#L1-L58) - `callTimes`, `withCallTimes` and `startOf`"
  - "[code://packages/sdk/src/tools/server.ts#L33-L50](../../packages/sdk/src/tools/server.ts#L33-L50) - `TOOLS_PREFIX`, the protocol version and `ToolsChanged`"
  - "[code://packages/agent-acp/src/session/opening.ts#L136](../../packages/agent-acp/src/session/opening.ts#L136) - the ACP session asks for `toolsServer`"
  - "[code://packages/sdk/src/types/computers.ts#L319-L334](../../packages/sdk/src/types/computers.ts#L319-L334) - `ComputerPort.reach`, the URL a machine uses for an address of this host's"
  - "[code://packages/agent-acp/src/plugin.ts#L269-L290](../../packages/agent-acp/src/plugin.ts#L269-L290) - `hostTools`, per preset over the plugin setting"
  - git://d9d4f950^ - the deleted decisions this spec was written from: a-tool-calls-times-are-stamped-as-ahpd-keys, a-tool-calls-times-are-stamped-by-its-plugin, a-tool-says-when-it-needs-advanced-permission, artifact-answers-match-the-reference, host-tool-declares-what-it-does, pull-request-artifact-on-both-paths, the-hosts-tools-are-an-mcp-server-each-backend-may-take
---

The host gives every session its own tools, the protocol `serverTools`, as `HostTool` records from `hostTools()` in [`code://packages/sdk/src/tools/index.ts`](../../packages/sdk/src/tools/index.ts).
The nine session tools and the three artifact tools have the names and schemas of the VS Code agent host.
This is so that a skill written for that host works here.
Six more are this host's own: `ahp_resource`, `ahp_terminals`, `schedule_wakeup`, and the three scheduled-call tools `schedule_tool_call`, `list_scheduled_tool_calls` and `cancel_scheduled_tool_call`.
Each tool says what it does to the world in `effects`, and a backend's policy reads that to decide what to ask.
A backend calls the tools in its own process, or through an MCP endpoint that the host opens for the session.
The host also stamps the times of every tool call in its `_meta`.

## Scenarios

### A tool says what it does

WHEN a plugin gives a `HostTool`
THEN its `effects` can say that it reads, writes, uses the network or is destructive
AND a backend that runs the tool reads `effects` for its approvals.
The `effects` are the tool's own claim, and a tool that says nothing has none.

### A tool behind a plugin option

WHEN the computer plugin's option `tools` is not true
THEN the plugin registers no tool, so none is in a session, in `serverTools` or in a bound list.
WHEN `tools` is true
THEN the plugin registers them, and the sessionless ones are served to a caller with no session.
In 0.17 the daemon's `advancedTools: true` sets `tools` for a computer plugin entry that sets none, and 0.19 drops the key.
WHEN root config `artifactTools` is not `true`
THEN no session is offered the three artifact tools.
`artifactTools` is false by default, as in VS Code's host, and is read when a chat's tools are bound.

### A tool shapes itself for one session

WHEN a tool has `forSession`
THEN the session's title strategy can take the tool out of the list or change its definition.
WHEN a tool has `instruction`
THEN that text goes into the agent's instructions only for a chat that is handed the tool.
agent-acp sends the session's instructions on the first prompt alone, wrapped in `<host_instructions>`.
agent-claude gives them on the first prompt and on the first prompt after a compaction.
The artifact tools have no `instruction`: the add tool's description says when to record one.
WHEN a tool has `deferLoading`
THEN a harness may put the tool behind tool search, and the published definition does not show it.

### An action runs as a tool

WHEN an adapter declares an `action` capability and has a `run`
THEN the host offers one tool for it, at load, named `<adapter>_<action>` with each character outside `[A-Za-z0-9_]` written as `_`
AND the tool's input schema is the capability's `input`.
WHEN a session's bindings name a connector of that adapter, from the `connectors` key of its config or from a plugin's `registerBindings` reader
THEN the session sees the tool, with no `connector` argument when it binds one.
With two or more, `connector` is required, with an `enum` of the aliases.
AND a session that binds none of the adapter does not see the tool.
WHEN the model calls the tool
THEN the host reads the bindings again and resolves the alias.
It checks that the connector is open, is of the tool's adapter, and is one the session's owner may read.
AND then it calls the adapter's `run` with the connector and the input, without the `connector` argument.
An error names the alias the model used and the reason, and never the connector's id or a secret.
A key the session was started with wins a shared alias over a reader's map.
An action tool is not opt-in: a binding is what offers it.

### An action says its effect

WHEN an `action` capability says `effect: 'read'`, `'write'` or `'destructive'`
THEN its tool says `readOnlyHint`, `destructiveHint` and `effects` to match, on a session and on `/mcp`
AND `toolReady` asks about a `destructive` action every time with Allow Once and Skip, as for `eligibleForAutoApproval: false`
AND the operator's `eligibleForAutoApproval` naming the tool `true`, or `host/*` `true`, lets it run as any tool.
WHEN a capability says no effect
THEN its tool is as it was: `readOnlyHint: false` and no `effects`.

### A connector runs only some actions

WHEN an adapter has `actions(connector)`
THEN a session sees an action's tool only when a bound connector's answer names the action
AND the `connector` choices hold only those aliases, on a session and on `/mcp`
AND the channel's `run` refuses a call of an action the connector's answer does not name.
WHEN an adapter has no `actions`, or it answers nothing or throws
THEN every connector of the adapter runs every action, as before.

### An action with no session where a session would ask

WHEN a plugin's `toolsFor` runs a connector action, as a flow does
AND a session's call of it would ask every time, because `eligibleForAutoApproval` sets it `false` or it is `destructive` and not set `true`
THEN with `sessionlessActionAsks: 'ask'`, the default, the call waits for its owner on the host's list, as *A call waits for a person* says
AND with `sessionlessActionAsks: 'run'` the call runs as it did before the setting
AND with `sessionlessActionAsks: 'refuse'` the call is refused with an error that names the rule, and an access line says `asks-every-time`
AND under `managedRules: 'handed'` the call runs.

WHEN `/mcp` runs the same call
THEN it runs whatever the setting says, and the connectors channel audits it.
The caller is a signed-in person whose own client asks them from the tool's hints.

### A call waits for a person

WHEN a session's chat waits on a tool confirmation or a question, a scheduled call asks, or a plugin's call asks
THEN the host puts one item on its list, a session's under its `inputNeeded` id, and says it with `x-ahpd/approvals/changed` and the `approval` event
AND `x-ahpd/approvals/list` shows it to a holder of `approval:answer` who may answer it
AND the first answer wins, from the chat, `x-ahpd/approvals/answer`, or `x-ahpd/answerScheduledCall`
AND the item goes from the list and the session, and a later answer is refused as already answered.

WHEN a sessionless item's call names a connector the host knows
THEN the item and its `approval` event carry `connectorLabel`, the connector's account as its last check named it, else its title
AND `x-ahpd/approvals/list` shows it to whoever sees the item
AND a session's item names an alias, so its event carries no `connectorLabel`.

WHEN a session's item is answered from the list
THEN the host sends the chat's own `chat/toolCallConfirmed` or `chat/inputCompleted` as the person who answers
AND the gate refuses what it would refuse in the chat, and a grant the answer picks is kept as the chat keeps it
AND every other waiting item the grant now allows is answered with it.

WHEN a sessionless item waits
THEN it shows its tool, the connector its input names, and the input
AND it offers Allow and Deny, and Always on a scheduled call where no rule asked
AND it waits the call's `wait` seconds, 1800 by default and 86400 at most, and `0` fails the call at once
AND a refusal, a wait that runs out, or a caller that stops waiting fails the call with no run.

| Item | Who sees and answers it |
| --- | --- |
| A session's | A holder of `chat:answer` who owns the session, acts for it, is a member, or holds `session:others` |
| A scheduled call's or a plugin's call's, owned by a person | That person |
| Owned by the host or a plugin | A holder of `*:*` |

### An artifact is added

WHEN an agent calls `add_artifact_or_reference` with a value that the session does not hold
THEN the host adds it under a new id
AND the answer is `Added artifact: <id>` or `Added reference: <id>`.

### A reference becomes an artifact

WHEN an agent adds as an artifact a value that the session holds as a reference
THEN the host changes the entry in place and keeps its id
AND the answer is `Promoted artifact: <id>`.
WHEN the value is already held as an artifact, or is added again as a reference
THEN nothing changes
AND the answer is `Already recorded: <id>`.
These answers are the same as those of the VS Code agent host.

### An artifact is removed or refused

WHEN an agent calls `remove_artifact_or_reference`
THEN the answer is `Removed artifact: <id>` or `Removed reference: <id>`.
WHEN an added entry has a type that is not in the list, a link that is not `http` or `https`, or an `agent-host-session:` URI
THEN the call fails with an error that names the field.
The types are `pullRequest`, `issue`, `commit`, `website`, `file` and `resource`.

### A pull request operation leaves an artifact

WHEN the `create-pr` operation opens a pull request, or finds the open one for the branch
THEN the result carries the URL, the title and the branch on both paths
AND the host records a `pullRequest` artifact with the title as its label and the URL as its link
AND it promotes the URL in the session's pull request facts in the same write.
See [Git and changes](git-and-changes.md).

### An agent reads an artifact's status

WHEN root config `artifactIntegrations` is on
THEN each session is offered `get_artifact_status`, with VS Code's name, description and schema, read-only and asking no approval
AND with no `artifact` it lists the recorded artifacts with their summaries.
WHEN an agent records an entry with the add tool, or Create PR records one
THEN the entry keeps the chat that recorded it in `origin`, and a promoted entry keeps the origin it had.
See [Git and changes](git-and-changes.md) for what a pull request shows.

### A tool call carries its times

WHEN a backend reports a tool call
THEN the call's `_meta` has `ahpd.startedAt`, and `ahpd.endedAt` and `ahpd.durationMs` when the call is done
AND the duration is the one the harness measured, or else the difference of the two times.
The reason: the protocol gives a tool call no time of its own.
A `_meta` on an action replaces the whole bag, so the times are merged into it.
The ACP, Claude, cofold and pi plugins all use `callTimes` and `withCallTimes` from `@ahpd/sdk`.

### The host tools as an MCP server

WHEN a backend asks `Start.toolsServer`
THEN the host opens an MCP endpoint for the session under `/ahp-mcp/<id>`, on its own listener
AND the endpoint has a bearer token of its own and closes when the session ends
AND it speaks the MCP transport of `2025-06-18`.
WHEN the host has no listener, as a daemon over stdio
THEN `toolsServer` gives nothing.

### A machine says where the host is

WHEN a session opens in a machine and the backend can take the host tools
THEN the machine's computer port is asked for the URL the machine uses for the daemon's address
AND an answer is the URL the session offers, in place of the one the endpoint was opened at.
WHEN the port answers nothing
THEN an endpoint on a loopback or wildcard address is out of reach, and the host tools are left out
AND any other address is offered as it is.
Docker Desktop answers `host.docker.internal` for a loopback or a wildcard endpoint.
Other Docker answers that name for a wildcard bind, and makes its machines with `--add-host host.docker.internal:host-gateway`.
A dev container is answered on Docker Desktop alone, because the Dev Container CLI is given no `--add-host`.
A machine on another box's Docker, or a box over ssh, answers nothing.

### A tool list change on the MCP server

WHEN the session's tools change
AND the backend asked for `notify`
THEN the endpoint sends `list_changed` on its open stream.
WHEN the backend asked for `list`, or gave nothing
THEN the next `tools/list` gets the new list.

### Which backend uses the MCP server

WHEN an ACP session opens
AND `hostTools` is not off for the preset or the plugin, and the server can take an HTTP MCP server
THEN the session gives the host tools to the server as the MCP server `ahp`.
The Claude, cofold and pi backends call the tools in their own process.
The Claude backend gives them to the CLI as an in-process `ahp` server.
See [Agent backends](agent-backends.md).

### A host tool that needs no confirmation

WHEN a bound host tool sets `confirm: false`
THEN `toolReady` in [`code://packages/sdk/src/host/spawn.ts`](../../packages/sdk/src/host/spawn.ts) approves the call automatically across every backend, including MCP-prefixed names and `call_mcp_tool` wrappers for `ServerName: "host"`
AND an explicit deny rule, managed ask rule, or `eligibleForAutoApproval: false` still refuses or asks as usual.

### A rule names a host tool

WHEN a backend asks about a call of a bound host tool by its own name, `mcp__host__<tool>` or a `call_mcp_tool` wrapper for `ServerName: "host"`
THEN `toolReady` reads it as tool `<tool>` of MCP server `host`
AND `Mcp(host/<tool>)`, `Mcp(host)` and a bare `Mcp` match it, as they match a call no backend asks about
AND a question the backend asks as a shell, a read or a write keeps that kind
AND another server's tool with the same name is not the host's.

### An agent reads a sleeping session

WHEN `get_session_context` names a session that this host does not run now
THEN the host reads the chat's turns from the transcript the session keeps, as a client's snapshot of it reads them
AND starts no agent to read it
AND the answer says `asleep`, with no running turn and no pending messages.
Before this, the answer was an empty transcript that did not say why.

### A plugin takes a send_message target

WHEN a plugin registers a send target for a prefix, such as `bot:`
AND `send_message` names a `session` that starts with that prefix
THEN the host asks the caller's `session:write` first
AND hands the plugin the target, the message, and the session, chat and turn of the call
AND answers what the plugin answers, or its refusal
AND looks for no session of that name.
WHEN the call is `replace` or `cancel`
THEN it is refused, since the plugin keeps no queue for them.
WHEN two plugins take one prefix, or one prefix starts another
THEN the second is reported and left out.
The reason: a bot is no session, and only the bot plugin knows where a message to a bot goes.
