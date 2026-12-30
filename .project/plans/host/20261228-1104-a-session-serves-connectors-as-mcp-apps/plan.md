---
title: A session serves its connectors as MCP Apps
domain: host
status: built
priority: medium
created: 2026-12-28
revalidated: 2026-12-28
requires:
  - plans/host/20261227-0504-a-connector-is-switched-in-a-session/plan.md
refs:
  - git://3b0ec380b - the last commit that holds the brief `a-session-serves-mcp-apps.md`, which this plan covers
  - "[code://packages/sdk/src/host/connectorswitches.ts#L230-L270](../../../../packages/sdk/src/host/connectorswitches.ts#L230-L270) - `customizationOf`, which now carries `channel` and `mcpApp`"
  - "[code://packages/sdk/src/host/mcpchannel.ts](../../../../packages/sdk/src/host/mcpchannel.ts) - the page and its resolve, the channel URI, and the channel's two methods"
  - "[code://packages/sdk/src/connectors/actions.ts#L148-L275](../../../../packages/sdk/src/connectors/actions.ts#L148-L275) - `actionsOf` and `connectorTool`, the tools the agent is offered for one connector"
  - "[code://packages/sdk/src/connectors/channel.ts#L362-L369](../../../../packages/sdk/src/connectors/channel.ts#L362-L369) - `readsConnector`, the rule the switches list a connector by"
  - "[code://packages/sdk/src/host/spawn.ts#L761-L790](../../../../packages/sdk/src/host/spawn.ts#L761-L790) - `hostToolCallAsks`, the agent's question read for a call no backend asks about"
  - "[code://packages/sdk/src/host/approvals.ts](../../../../packages/sdk/src/host/approvals.ts) - the approvals list, where a channel's call waits"
  - "[code://packages/sdk/src/host/chatactions.ts](../../../../packages/sdk/src/host/chatactions.ts) - `keepGrant`, the grant a chat's answer keeps, shared with the list"
  - "[code://packages/sdk/src/host/handshake.ts#L467](../../../../packages/sdk/src/host/handshake.ts#L467) - the capabilities kept by client id, which the client row reads"
  - "[code://packages/sdk/src/access/users.ts#L39](../../../../packages/sdk/src/access/users.ts#L39) - the `member` role holds `mcp:call`"
  - https://github.com/microsoft/agent-host-protocol/blob/47e5e833/docs/specification/mcp-channel.md - the `mcp://` channel and its capability sets
  - https://github.com/microsoft/agent-host-protocol/blob/47e5e833/docs/guide/mcp.md - the MCP Apps section: a host advertises a server's tools with `channel` and `mcpApp`
  - https://github.com/microsoft/vscode/blob/f5b2b95f/src/vs/platform/agentHost/common/agentHostFileSystemProvider.ts - VS Code resolves a resource before it reads it
  - https://github.com/microsoft/vscode/blob/f5b2b95f/src/vs/platform/agentHost/browser/agentHostProtocolClient.ts - `handleMcpRequest` puts `channel` in a request's params
  - https://github.com/microsoft/vscode/blob/f5b2b95f/src/vs/workbench/contrib/chat/browser/aiCustomization/toolsListWidget.ts#L482 - a tool under a connected server is drawn with no switch
  - https://github.com/microsoft/vscode/blob/f5b2b95f/src/vs/workbench/contrib/chat/browser/aiCustomization/embeddedMcpServerDetail.ts#L842-L855 - Edit Configuration looks up `servers.<name>` in a server's source file
  - https://github.com/microsoft/vscode/blob/f5b2b95f/src/vs/workbench/contrib/chat/browser/agentSessions/agentHost/agentHostCustomizationService.ts#L376 - the `name` VS Code looks up is the customization's own `name`
  - https://github.com/microsoft/vscode/blob/f5b2b95f/src/vs/platform/files/common/fileService.ts#L538-L555 - a save checks the time and the size, and a time of 0 never says a file is newer
  - https://github.com/microsoft/vscode/blob/f5b2b95f/src/vs/workbench/contrib/mcp/browser/mcpToolCallUI.ts#L174-L202 - VS Code hands a channel's notification to an MCP App open on it
  - "[code://packages/sdk/src/kinds/operations.ts#L480-L640](../../../../packages/sdk/src/kinds/operations.ts#L480-L640) - `x-ahpd/invokeOperation`, which a save of the settings file runs"
---

## Goal

A connector a session lists works in a client as VS Code's own MCP servers do.
Its path opens a page, its tools are listed, and an App's View can call them.
A call from a client is the person's own call, asked and audited as such.

## Reconnaissance

### Searches performed

- `rg "handleMcpRequest" vscode/src/vs/platform/agentHost` - VS Code sends an MCP request with `channel` in its params, and reads `channel` on the entry.
- `rg "notServed" packages/sdk/src` - a read of a scheme with no provider is refused in `resourcemethods.ts` and in `tooling.ts`.
- `rg "projectActionForClient|projectSnapshot" packages/sdk/src` - the two places an envelope and a snapshot are rewritten for one connection.
- `rg "sessionlessActionAsks|approvals.wait" packages/sdk/src` - a call with no turn waits on the approvals list.

### Runtime path

```
switches -> customizationOf: channel + mcpApp -> session state -> every connection
client request { channel: mcp://... } -> host handle -> connectorChannel.handle
  -> known session (running or in its record) -> session gate (subscribe) -> readsConnector -> entry carries this channel
  -> tools/list: actionsOf + connectorTool
  -> tools/call: mcp:call -> hostToolCallAsks -> approvals.wait -> connectors.run as the caller -> audit
client resourceResolve connectors://a/b.json -> page provider (authorize: readsConnector) -> file, size
client resourceRead connectors://a/b.json -> page provider (authorize: readsConnector) -> settings file
client resourceWrite connectors://a/b.json -> gate as x-ahpd/invokeOperation connector/update
  -> parse servers.<id> -> id, adapter, keys and secrets checked -> invokeOperation.handle -> putOne
```

### Gaps

- A read of `connectors://` was refused: nothing served the scheme.
- No `mcp://` channel was served, so VS Code showed *No tools*.
- `capabilities.mcpApps` was kept for the client row and read nowhere else.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Part 1 is the connectors, which ahpd serves itself; the backends' servers are a plan for each backend | Softov, 2026-12-28, in the brief: "Part 1, connectors. ahpd serves these itself." | 01 |
| A read of `connectors://<adapter>/<id>` answers a short page: adapter, title, account, state and actions with their effect | Softov, 2026-12-28, in the brief: "A read of `connectors://<adapter>/<id>` answers a short page: adapter, account, state and actions." | 01 |
| Only a person who may read the connector reads its page, by the switches' rule | Softov, 2026-12-28, in the brief: "Only a person who can read that connector gets it, the same people who see the switch." | 01 |
| A connector's entry carries `channel` and `mcpApp.capabilities.serverTools` for every client, whether or not it declared `mcpApps`, in the snapshot and in every action | Softov, 2026-12-29: VS Code declares no `mcpApps`, so serve every client | 02, 05 |
| `tools/list` lists the connector's action tools, as the agent is offered them | Softov, 2026-12-28, in the brief | 02 |
| A call needs a read of the connector and the session, and `mcp:call` | Softov, 2026-12-28: "The caller may read the connector and the session, and holds `mcp:call`." | 03 |
| A call asks as the agent's call asks: the rules, the session's confirmation and the approvals list; a destructive action always asks | Softov, 2026-12-28: "It asks as the agent's call asks: the session's confirmation and the approvals list." | 03 |
| A call acts as the caller, and the audit names the caller and the session | Softov, 2026-12-28: "It acts as the caller, and the audit names the caller and the session." | 03 |
| The agent is told of a call only where the root key `connectorCallNotes` says so; it is off by default, and the note names the tool alone | Softov, 2026-12-28: "The agent is told of it only where a root option turns that on; it is off by default." | 03 |
| A connector switched off in a session has no channel, and a call on it is refused | Softov, 2026-12-28: "A tool of a connector turned off in a session is no longer offered there." | 02 |
| No protocol is made for one tool's switch; it stays an open point | Softov, 2026-12-28: "Do NOT invent protocol for it; leave it as the brief's open point." | - |
| The channel URI is `mcp://connectors/<session in base64url>/<adapter>/<id>` | (defaulted: opaque, stable for the session and the connector, and read back with no table) | 02 |
| `mcpApp` is on every connector entry; `channel` only while the connector is on in the session and ready | (defaulted: the specification lets a host clear `channel` outside `ready`) | 02 |
| A backend's MCP server is said as its backend reports it, `channel` included, to every client | (defaulted: AHP's test cases 161, 235 and 237 expect a host to pass it through; Part 2 decides) | 02 |
| A client that did not declare `mcpApps` is served the channel; every other gate stays: a read of the session and the connector, and `mcp:call` for a call | Softov, 2026-12-29: serve every client, and keep every other gate | 05 |
| The channel of a session that is not running is open: its owner, bindings and switches are read from its record, as its snapshot reads them | (defaulted: a subscribe opens such a session, and its snapshot carries the channel) | 05 |
| A call in a session that is not running starts no agent: it runs through the connectors as the caller, asked by the rules and Allow All its record keeps | (defaulted: the call never needed the agent, and nothing about who may call changes) | 05 |
| Allow in this Session on a session that is not running is kept in its record, and said where its state is held | (defaulted: the record is where the session reads it when it runs again) | 05 |
| `resourceResolve` of a connector's page answers a `file` with the size of the page and no `mtime`, refused as the read is | (defaulted: VS Code stats a resource before it reads it; the page is made at each read and has no time of its own) | 05 |
| A connector's entry names its page as `uri: connectors://<adapter>/<id>.json`, and the page is JSON as `application/json`: id, title, adapter, account, state, and each action's name, description and effect | Softov, 2026-12-29: "use .json initially. we see about yaml/md on future cases or configurable" | 06 |
| YAML or Markdown pages may come later, or be configurable; neither is built | Softov, 2026-12-29: "we see about yaml/md on future cases or configurable" | - |
| The entry's `id`, the bindings, the decisions and the channel keep `connectors://<adapter>/<id>`, and a read of that plain form answers the same JSON page | (defaulted: a toggle names the `id`, so the decisions and session records stay as they are, and serving both forms needs no refusal path) | 06 |
| A connector's `.json` is its settings file: the shape `ahpd connector --from-file` takes, with each secret as its `$secret` reference as stored, and no actions | Softov, 2026-12-29, after his VS Code check: the file is the connector's config "in the same shape `ahpd connector --from-file` takes", secrets "as their `$secret` references exactly as stored, never values", and "the actions list goes away" | 07 |
| The file is `{ "servers": { "<name>": { ... } } }`, a trial, so VS Code's Edit Configuration finds the connector | Softov, 2026-12-29: "Wrapper, to test first: the file is `{ \"servers\": { \"<name>\": { ...config } } }`" | 07 |
| A connector entry's `name`, and the file's key, is the connector's id; the title and account stay in `vscode.mcpServerDisplayName`, which VS Code draws instead; a save under another key is refused | Softov, 2026-12-29: "it was not better to use the id? since it cannot be changed?" | 11 |
| A connector's entry advertises `serverTools.listChanged`, and its channel says `notifications/tools/list_changed` when what `tools/list` answers moves: the adapter's actions, the state to or from ready, the actions its config offers, or a switch in the session | Softov, 2026-12-29: "I think the reload is a good thing to have." | 12 |
| The notice goes to each connection subscribed to the session that may read the connector, and nothing is sent where the list answers as it did, or for a connector listed for the first time | (defaulted: as `tools/list` is gated, and a channel no client listed has no list to refresh) | 12 |
| A put says its connectors once, after it opens and checks the connector, and a change of the actions a connector offers is said as a change of its connectors | (defaulted: a put closed the connector and said it not ready before it opened again, so each save flickered its channel) | 12 |
| A save is `connector/update`: the same gate, checks and records, so only a person who may update the connector saves it | Softov, 2026-12-29: "A write parses the file and applies it as `connector/update` would - the SAME gate" | 07 |
| A secret field refuses a typed value, naming the vault; the reference the record holds passes | Softov, 2026-12-29: "a plain value there is refused with a message saying to put it in the vault and reference it. Unchanged references pass." | 07 |
| `connector/update` takes a new `$secret` reference when the person may read that secret in the vault, from the file, the CLI and ahpw alike; another is refused, saying why | Softov, 2026-12-29: "Their own vault only": their own secrets, "root and admins may name any", by the vault's existing read rule | 08 |
| The rule is `ahpd vault list`'s, shared as `vaultRefusal`: `host:` needs `config:read`, `team:` needs `team:write` and the team, `user:` is the person's own | Softov, 2026-12-29: "Admins: keep the vault rule as built." | 08 |
| A new reference is readable by both the person who saves and the connector's owner, by `vaultRefusal`; the refusal names who may not read it | Softov, 2026-12-29: "A new `$secret` reference must be readable by BOTH the person saving and the connector's owner" | 09 |
| A host connector takes a `host:` secret alone | Softov, 2026-12-29: "A host-owned connector (owner root/host) takes only host secrets." | 09 |
| An update that moves the connector asks the new owner | Softov, 2026-12-29: "If the update also changes the owner, check against the new owner." | 09 |
| A team's connector takes that team's secrets alone | (defaulted: a team holds no grant of its own, so it reads its own scope, as a host connector reads the host's) | 09 |
| A `user:` owner is asked as the host knows them; with no users directory, as a person with no grant | (defaulted: [code://packages/server/src/commands/run.ts](../../../../packages/server/src/commands/run.ts) `principalOf` through `actingFor`) | 09 |
| The root connection is not asked as a person, and the owner still is | (defaulted: root may read any secret, and the owner's rule is about the connector) | 09 |
| A reference the record holds stays on any later put while the owner stays | (defaulted: an edit of another field, or a sign-in, must not drop a reference the record holds) | 09 |
| `replace` stays a field of `connector/update`, shown in the CLI and ahpw's form | Softov, 2026-12-29: "`replace` stays visible in the CLI and ahpw's form." | 08 |
| A reference that replaces the connector's own secret removes that secret from the vault | Softov, 2026-12-29: "Deleting the connector's own old secret from the vault: keep as built." | 08 |
| A save of the file as it was read keeps every secret and writes nothing to the vault; only a field absent from the file is cleared | Softov, 2026-12-29, after an unchanged save lost three secrets live: "an unchanged own reference (and \"\" / <set>) is KEPT under replace, never cleared or deleted" | 10 |
| A put deletes no secret its stored record still references, and deletes only after the record is stored and its connector opened | Softov, 2026-12-29: "never delete a vault secret in the same update that still references it, and do any deletion only after the update has stored and the connector opened successfully" | 10 |
| A save clears what the file leaves out: a config field, the title, the tags and the session default; a required field left out is refused by name | Softov, 2026-12-29: "A save removes settings deleted from the file: the file is the whole config. A config field missing from the saved file is cleared, except a required field, which is refused with its name." | 08 |
| The clearing is `connector/update`'s `replace`, which the file's save sends; without it an update keeps every field it is not sent, as the CLI's does | Softov, 2026-12-29: prefer "a flag on connector/update used only by the file write" so "the CLI's `connector update` partial semantics stay unchanged" | 08 |
| A changed `id` or `adapter` is refused with why; a key the file does not take is refused by name, as `--from-file` refuses one | Softov, 2026-12-29: "Fields the file cannot change (id, adapter) are refused if changed, with a clear message. Unknown keys refused" | 07 |
| The resolve answers an `etag` of the text and no `mtime`; a write honours `ifMatch` against it, and is written whole | (defaulted: VS Code's save checks the time, and 0 never conflicts; `ifMatch` is the protocol's lost-update check) | 07 |
| The read stays gated by `readsConnector`, and the resolve as now | Softov, 2026-12-29: "The read stays gated by `readsConnector` as now; resolve as now." | 07 |
| A provider's `authorize` excuses `resourceResolve` as it excuses `resourceRead`, on every plugin scheme | Softov, 2026-12-29: "every plugin schema." A resolve says less of a URI than its read. | 05 |
| Every `member` keeps `mcp:call`, so a member who reads a connector and a session may call its tools | Softov, 2026-12-28: "mcp:call for members: keep." | 03 |
| A call that asks waits on the approvals list alone, with no turn and no protocol change | Softov, 2026-12-28: "waits on the approvals list ONLY (not in the chat, no turn, no protocol change)" | 03 |
| The session's owner and whoever may answer in the session answer it; the item's owner is the session's owner, and push follows the rules of every item | Softov, 2026-12-28: "answerable by the session's owner and anyone who can answer in that session today" | 03 |
| It offers the options the agent's confirmation of the tool offers, and Allow in this Session keeps the grant the chat keeps; a destructive action offers no grant | Softov, 2026-12-28: "offers the same options the agent's confirmation of that tool would offer, including Always where it applies" | 03 |
| The grant is the tool's name in the session's `permissions`, as `grantOf` keeps the call's tool name | (defaulted: [code://packages/sdk/src/host/permissions.ts#L741](../../../../packages/sdk/src/host/permissions.ts#L741)) | 03 |
| A channel that is not open answers `-32008`; a read of a connector that is not there is refused as one the reader may not read | (defaulted: a read tells nothing of a connector the reader may not know of) | 01, 02 |
| Allow All of the session or the host counts only for a caller who owns the session or acts for it | (defaulted: as a turn's sender must, in `approvesFor`) | 03 |
| An action that ran and failed answers `isError: true`; a refusal before the run is a JSON-RPC error | (defaulted: MCP's split of a tool's error and a protocol error) | 03 |
| The audit record's `via` is `channel` | (defaulted: the record tells a person's call from the agent's) | 03 |
| `connectorCallNotes` is a boolean, a flag too, `config:change`, and taken while the daemon runs | (defaulted: as `connectorSwitchNotes`) | 03 |

## Proposed architecture

- **Data flow** - the switches add `channel` and `mcpApp` to each connector's entry, which every client reads.
- **Event flow** - a switch, a state change, a new connector or a plugin fold publishes the session again. A channel whose tools moved says `list_changed`.
- **State flow** - a session that is not running is read from its record; nothing new is stored.
- **Layer responsibilities** - `packages/sdk`: the page, the channel, the projection, the question and the note · `packages/server`: the root key.
- **Source-of-truth files** - [`code://packages/sdk/src/host/mcpchannel.ts`](../../../../packages/sdk/src/host/mcpchannel.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - A connector's page is read](task-01-a-connector-page-is-read.md) | done | - |
| [02 - The channel lists a connector's tools](task-02-the-channel-lists-tools.md) | done | - |
| [03 - A call asks and acts as the caller](task-03-a-call-acts-as-the-caller.md) | done | 02 |
| [04 - The docs say how](task-04-the-docs-say-how.md) | done | 03 |
| [05 - VS Code opens a connector and lists its tools](task-05-vs-code-opens-a-connector.md) | done | 03 |
| [06 - A connector's page is JSON](task-06-a-connector-page-is-json.md) | done | 05 |
| [07 - A connector's page is its settings file](task-07-a-page-is-the-settings-file.md) | done | 06 |
| [08 - A save names secrets and clears fields](task-08-a-save-names-secrets-and-clears.md) | done | 07 |
| [09 - The owner reads a named secret](task-09-the-owner-reads-a-named-secret.md) | done | 08 |
| [10 - A failed or unchanged save loses no secret](task-10-a-save-loses-no-secret.md) | done | 09 |
| [11 - A connector's name is its id](task-11-a-connector-name-is-its-id.md) | done | 10 |
| [12 - A channel says its tools moved](task-12-a-channel-says-its-tools-moved.md) | done | 11 |

## Risks and tradeoffs

- Every `member` holds `mcp:call`, so every member who reads a connector and a session may call its tools from a client.
- A call that asks holds its request open for up to 30 minutes, while the approvals list waits.
- The session's confirmation lives in a chat's active turn, so a channel's call waits on the approvals list alone.
- A grant the agent's call kept under its backend's tool name does not answer a channel's call, which reads the tool's own name.
- The question reads the `Mcp(host/<tool>)` rules of the agent's call; a rule that names the tool by its backend's own name does not match.
- Every scheme whose provider has `authorize` now lets a resolve through where it lets a read through.
- A `resourceWrite` of `connectors://` is gated as `x-ahpd/invokeOperation`, not as `connectors:put`; a host that serves no such command gates it as any other scheme.
- The `servers` wrapper is a trial: a client other than VS Code reads a file with one more level.
- `replace` is a field of `connector/update`, so the CLI has `--replace` and ahpw's form shows it, off by default.
- A reference the record holds is not asked again while the owner stays, so a grant lost later leaves it in place.
- VS Code at `f5b2b95f` hands `list_changed` to an MCP App open on the channel alone. Its Tools page and its tool approvals list a server once, and list again only when the channel or the session moves.

## Resume state

- **Done so far:** tasks 01 to 04, 2026-12-28; tasks 05 to 12, 2026-12-29, with Softov's answers of that day.
- **Next action:** Softov's VS Code check, in [connector-mcp-channel-checks.md](../../../pending/connector-mcp-channel-checks.md), with the edit and save of the settings file.
- **Open questions:** none.
- **Watch out for:** the entry's `uri` ends in `.json` and its `id` does not.
  A toggle names the `id`, and the `name` is the connector's id.

## Final verification checklist

- [x] `pnpm typecheck`, `pnpm i18n` and the related tests pass.
- [x] The full `pnpm test` runs; see [implemented.md](implemented.md).
- [ ] Softov's VS Code check in [connector-mcp-channel-checks.md](../../../pending/connector-mcp-channel-checks.md).
