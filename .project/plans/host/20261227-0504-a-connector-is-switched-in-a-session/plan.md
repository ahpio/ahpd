---
title: A connector is switched on or off in a session
domain: host
status: active
priority: medium
created: 2026-12-27
revalidated: 2026-12-27
requires:
  - plans/host/118-a-connector-action-runs-as-a-tool/plan.md
  - plans/host/83-p4-customization-switched-for-all-sessions/plan.md
refs:
  - "[code://packages/sdk/src/host/sessionconfig.ts#L335-L355](../../../../packages/sdk/src/host/sessionconfig.ts#L335-L355) - the `connectors` key, set at the start and closed after"
  - "[code://packages/sdk/src/host/tooling.ts#L640-L680](../../../../packages/sdk/src/host/tooling.ts#L640-L680) - `sessionBindings`, read live by every tool list and every call"
  - "[code://packages/sdk/src/connectors/actions.ts](../../../../packages/sdk/src/connectors/actions.ts) - the action tools, offered to a session that binds a connector of their adapter"
  - "[code://packages/sdk/src/connectors/channel.ts#L585-L600](../../../../packages/sdk/src/connectors/channel.ts#L585-L600) - `mayRead`, the connectors channel's read rule"
  - "[code://packages/sdk/src/plugins/enablement.ts](../../../../packages/sdk/src/plugins/enablement.ts) - the folder and global decisions, which assume a customization is on"
  - "[code://packages/sdk/src/host/chatactions.ts#L2220-L2360](../../../../packages/sdk/src/host/chatactions.ts#L2220-L2360) - `session/customizationToggled`"
  - "[code://packages/sdk/src/host.ts#L1340-L1356](../../../../packages/sdk/src/host.ts#L1340-L1356) - `laid`, where a session's customizations are composed"
  - "[code://packages/sdk/src/host/tooling.ts#L3880-L3917](../../../../packages/sdk/src/host/tooling.ts#L3880-L3917) - `turnInstructions`, where a note waits for the next turn"
  - file:///github/agent-host-protocol/types/channels-session/state.ts - `McpServerCustomization` and `CustomizationEnablement`
  - file:///github/externals/vscode/src/vs/platform/agentHost/common/meta/mcpCustomizationMeta.ts - the `_meta` keys VS Code reads on a host MCP server
  - file:///github/externals/vscode/src/vs/workbench/contrib/chat/browser/agentSessions/agentHost/agentHostCustomizationService.ts - `getMcpServers`, what a row and its switch read
  - file:///github/externals/vscode/src/vs/workbench/contrib/chat/browser/aiCustomization/mcpListWidget.ts - the MCP Servers page and its scopes
---

## Goal

A person sees each connector they may read on a session's MCP Servers page, with a switch.
Turning the switch on gives the session that connector's action tools, and turning it off takes them away, while the session runs.
The switch has the three scopes VS Code already offers: this session, the folder, and every session.

## Reconnaissance

### Searches performed

- `rg "connectors" packages/sdk/src/host` - the `connectors` key is the only way a session binds a connector, and it is closed once the session starts.
- `rg "registerBindings" packages` - the bot plugin is the one plugin that answers a session's bindings.
- `rg "mcpServerSource|mcpServerConnectorName" vscode/src` - VS Code reads `agentHost.mcpServerSource` and `vscode.mcpServerDisplayName` to label a row; `vscode.mcpServerConnectorName` starts Copilot's own GitHub sign-in.
- `rg "mcpServer" ahpw/src/resources/sessions` - ahpw draws a session's top-level MCP servers with a switch and a menu for each scope.

### Runtime path

```
connectors channel refs -> tooling: listed for the session's owner -> laid: session customizations
client switch -> session/customizationToggled -> tooling: store and session decision
  -> sessionBindings adds or drops the alias -> serverToolsChanged + retool -> the backend's tools
```

### Gaps

- A running session cannot gain or lose a connector.
- The enablement store drops a decision that equals on, so a connector whose default is off cannot be kept on for a folder or for every session.
- A connector reference carries no state and no default for sessions.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Each connector is an MCP server customization in the session, with a switch | Softov, 2026-12-27: "I think it should be A." | 03 |
| Grouping, such as a plugin per adapter, waits until the single entries work | Softov, 2026-12-27: "A grouping can be done latter once A valid we can see if vscode does support something alike onto the plugin it renders." | - |
| The connector's sign-in on the MCP server itself is later work | Softov, 2026-12-27: "So latter we can wire the sign of a connector onto the mcp itself, as a bridge." | - |
| A connector is on by default, and its record may say `sessionDefault: "off"` | Softov, 2026-12-27: "default state can be on for now or when adding the connector can be defined on the action." | 02 |
| Only a connector the session's owner may read is listed, by the connectors channel's rule; the check on each call stays | Softov, 2026-12-27: "I think it also need to check permission, like root, owner, team. so it does not even show." | 03 |
| The scopes are this session, the folder and every session, kept as other customizations are | Softov, 2026-12-27: "scope as the ahp protocol does and we did. for now this session, folder, everywhere as we did." | 04 |
| A bot keeps its own `connectors` binding, and its session gets no switches | Softov, 2026-12-27: "bot keep as is for now. lets first validate the concept." | 03 |
| The agent is told nothing by default; the root key `connectorSwitchNotes` turns on a note | Softov, 2026-12-27: "telling the agent, I don't think it need 'text', but maybe some people will want. I think it could be configurable on host root key." | 05 |
| This work is apart from the Instagram and WhatsApp work, and is based on main | Softov, 2026-12-27: "I think we will need to separate work from this insta;wp work." | - |
| A connector the switch binds goes by its title as a slug, or its id, with `-2` and on where the alias is taken | (defaulted: the model names an alias, and a title keeps the id from the model) | 03 |
| A connector named in the start `connectors` map shows on, as the session's own decision; only a session switch takes it away | (defaulted: the start map is a decision about this session) | 03 |
| A session owned by a plugin, or one a plugin's reader answers bindings for, gets no switches | (defaulted: a bot or a webhook session keeps what its plugin binds) | 03 |
| The customization id and uri are `connectors://<adapter>/<id>`, the binding value | (defaulted: one string names the connector everywhere) | 03 |
| Its `name` is the connector's title, or its id; `_meta` holds `agentHost.mcpServerSource: account`, `vscode.mcpServerDisplayName` and `ahpd.connectorAlias` | (defaulted: VS Code labels the row "title (Connector)") | 03 |
| No `vscode.mcpServerConnectorName` and no `channel` | (defaulted: the first starts Copilot's GitHub sign-in, and VS Code's switch needs neither) | 03 |
| `icons` are the adapter's; `state` is `ready`, `stopped` for a connector that is off, and `error` with the state for the rest | (defaulted: the connector's own state) | 03 |
| The global and folder decisions are keyed `connectors://<adapter>/<id>` and stay when the connector goes or its reader loses access | (defaulted: the store's cap ages them out, and a connector made again with the same id finds them) | 04 |
| The session's own decision is kept in memory, as a backend customization's is | (defaulted: [code://packages/sdk/src/host/tooling.ts#L547](../../../../packages/sdk/src/host/tooling.ts#L547)) | 04 |
| A store setter takes the default a key falls back to, and a decision equal to that default is dropped | (defaulted: the smallest change that keeps a default-off connector on) | 01 |
| A connector added, removed, renamed, switched on or off, or whose state moves updates every open session | (defaulted: `onRefs` calls `Host.connectorsMoved`) | 04 |
| `connectorSwitchNotes` is a boolean, a flag too, `config:change`, and taken while the daemon runs | (defaulted: as `steerReadBack`) | 05 |

## Proposed architecture

- **Data flow** - the connectors channel's refs, filtered by the owner's read rule, become one customization each; the session's bindings take the ones that are on.
- **Event flow** - a toggle writes the store or the session's decision, then every open session is published again and retooled where its bindings moved.
- **State flow** - folder and global decisions in the enablement store; the session's own in memory; the default on the connector record.
- **Layer responsibilities** - `packages/sdk`: the store, the refs, the switches, the toggle and the note · `packages/server`: the root key and `onRefs`.
- **Source-of-truth files** - [`code://packages/sdk/src/host/connectorswitches.ts`](../../../../packages/sdk/src/host/connectorswitches.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - The store keeps a decision against a default](task-01-the-store-keeps-a-default.md) | done | - |
| [02 - A connector ref carries its state and default](task-02-a-ref-carries-state-and-default.md) | done | - |
| [03 - A session lists its connectors as MCP servers](task-03-a-session-lists-its-connectors.md) | todo | 01, 02 |
| [04 - A switch binds and unbinds a connector](task-04-a-switch-binds-a-connector.md) | todo | 03 |
| [05 - The agent hears a switch when the host says so](task-05-the-agent-hears-a-switch.md) | todo | 04 |
| [06 - The docs say how a connector is switched](task-06-the-docs-say-how.md) | todo | 05 |

## Risks and tradeoffs

- Default on gives every person's session the tools of every connector they may read - a connector record can say `sessionDefault: "off"`, and a person can switch one off everywhere.
- The session's own decision is lost at a daemon restart - the folder and global ones are kept, which is what a person usually sets.
- A change to a person's grants or teams reaches an open session at its next refresh, not at once - a toggle, a connector change or a new subscription each read it again.
- `state` in the refs makes `onRefs` fire when a connector's state moves - the tunnels and engines lists send their choices again, which is cheap.

## Resume state

- **Done so far:** tasks 01 and 02, 2026-12-27.
- **Next action:** [task-03-a-session-lists-its-connectors.md](task-03-a-session-lists-its-connectors.md).
- **Open questions:** none.
- **Watch out for:** `memoryEnablement` drops a decision equal to on, and the daemon's file store seeds itself through the setters.

## Final verification checklist

- [ ] `pnpm build`, `pnpm typecheck` and the related tests pass.
- [ ] The full `pnpm test` passes.
- [ ] Softov's VS Code check in [connector-switch-checks.md](../../../pending/connector-switch-checks.md).
