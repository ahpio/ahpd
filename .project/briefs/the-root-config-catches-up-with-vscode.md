---
title: The root config catches up with VS Code
created: 2026-12-01
refs:
  - git://da2af9b01 - ahpd main when the facts were checked
  - git://9f04a0193e28 - VS Code main when the facts were checked
  - "[decisions/root-config-declares-what-vscode-pushes-and-keeps-every-key.md](../decisions/root-config-declares-what-vscode-pushes-and-keeps-every-key.md) - every key a VS Code client pushes is declared, whether or not ahpd acts on it"
  - "[briefs/the-root-config-declares-title-generation.md](the-root-config-declares-title-generation.md) - the title keys, no fix for now"
  - "[code://UPSTREAM.md#L85-L92](../../UPSTREAM.md#L85-L92) - Pass 8, *Root config*, the open boxes"
  - "[code://packages/sdk/src/vscoderootconfig.ts#L63](../../packages/sdk/src/vscoderootconfig.ts#L63) - `vscodeRootProperties`, the keys ahpd declares for VS Code"
  - "[code://packages/sdk/src/vscoderootconfig.ts#L112](../../packages/sdk/src/vscoderootconfig.ts#L112) - `sessionSyncEnabled`"
  - "[code://packages/sdk/src/vscoderootconfig.ts#L392](../../packages/sdk/src/vscoderootconfig.ts#L392) - `sessionCatalogEnabled`"
  - "[code://packages/sdk/src/vscoderootconfig.ts#L433-L453](../../packages/sdk/src/vscoderootconfig.ts#L433-L453) - the three `*MultiRootEnabled` keys"
  - "[code://packages/sdk/src/vscoderootconfig.ts#L490-L496](../../packages/sdk/src/vscoderootconfig.ts#L490-L496) - `terminalAutoApproveRules`"
  - "[code://packages/sdk/src/vscoderootconfig.ts#L583-L599](../../packages/sdk/src/vscoderootconfig.ts#L583-L599) - `multipleChatProviders.enabled`, on by default here"
  - "[code://packages/sdk/src/host/spawn.ts#L630-L635](../../packages/sdk/src/host/spawn.ts#L630-L635) - the terminal rules: `terminalAutoApproveRules` when pushed, else the defaults"
  - "[code://packages/sdk/src/host/handshake.ts#L495](../../packages/sdk/src/host/handshake.ts#L495) - `initialize` says `multipleChatProviders` from the root config alone"
  - "[code://packages/sdk/src/host/root.ts#L451](../../packages/sdk/src/host/root.ts#L451) - `workspaceTrust`, declared beside `defaultShell`"
  - "[code://packages/server/src/rootconfig.ts#L38](../../packages/server/src/rootconfig.ts#L38) - the daemon's own keys, `mcpServers` among them"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/agentHostSchema.ts#L634-L677 - the proxy keys, `http.proxySupport` and the two certificate keys among them
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/agentHostSchema.ts#L902-L1268 - `platformRootSchema`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/chat/browser/agentSessions/agentHost/agentHostCopilotCliSettingsContribution.ts#L55-L80 - the window sends its terminal rules as shell rules in `permissions`, with `defaultUrlAllowRules` beside them
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentHostMultipleChatProvidersMeta.ts#L8-L17 - `vscode.multipleChatProviders` in `initialize` `_meta`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/protocolServerHandler.ts#L1090-L1098 - when a client may turn the gate on
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/protocolServerHandler.ts#L1161-L1164 - the host turns the gate on before it answers `initialize`
---

# The root config catches up with VS Code

ahpd's root config declares every key a VS Code client pushes, as [decisions/root-config-declares-what-vscode-pushes-and-keeps-every-key.md](../decisions/root-config-declares-what-vscode-pushes-and-keeps-every-key.md) says.
VS Code main added keys and dropped keys since ahpd last caught up, and a window now asks for chats on several agents in `initialize`.
This brief lists the difference at `9f04a0193e28`, so a plan can make the schema match again.

## What others do

VS Code's `platformRootSchema` at `9f04a0193e28` declares these keys that ahpd does not.
"Pushed" means a window setting mirrors into the key.

| Key | Line | Pushed | What it is |
| --- | --- | --- | --- |
| `http.proxySupport` | L652 | Yes | `off`, `on`, `fallback` or `override`, default `override` |
| `http.systemCertificates` | L665 | Yes | Default `true` |
| `http.systemCertificatesNode` | L671 | Yes | The Node.js certificates |
| `missionControlUseLocalCredentials` | L904 | Yes | Mission Control's credentials |
| `ahpJsonlLoggingEnabled` | L910 | Yes | The host's traffic log |
| `byokModelsEnabled`, `utilitySmallModel`, `byokUtilityModelDefault` | L936-L948 | Yes | Copilot's own models |
| `computerUseEnabled` | L1028 | Yes | Copilot's Computer Use |
| `githubArtifactMarkReadyIgnoredChecks` | L1162 | Yes | The Mark Ready ignored checks |
| `gitCoalesceReads` | L1181 | Yes | The host's Git reads |
| `modelRouter.enabled`, `modelRouter.decisionModel` | L1187-L1193 | Yes | The model router |
| `prewarmSessions` | L1205 | Yes | Default `true` since `a061e34a1721` |
| `terminalIgnoreDefaultAutoApproveRules` | L1248 | Yes | When on, the default terminal rules stop applying |
| `defaultUrlAllowRules` | L1254 | Yes | WebFetch allow rules that mirror the built-in defaults |
| `mcpSamplingAllowedServers` | L1052 | No | The host writes it after an approval |
| `mcpServers` | L1261 | No | The host's own MCP servers |
| `titleGeneration`, `activeAgentTitleGeneration`, `deferredTitleGeneration` | L1073-L1085 | `titleGeneration` only | The title keys |

- No file of VS Code's `src/vs/platform/agentHost`, `src/vs/workbench` or `src/vs/sessions` names `sessionSyncEnabled`, `terminalAutoApproveRules`, `sessionCatalogEnabled`, `copilotMultiRootEnabled`, `claudeMultiRootEnabled` or `codexMultiRootEnabled`.
- The window sends its terminal rules as shell rules in `permissions`, and the URL rules that mirror the defaults in `defaultUrlAllowRules`.
- A window sets `vscode.multipleChatProviders: true` in `initialize` `_meta` while its setting is on (`4a9d2fae03f6`).
- The host then turns its gate on before it answers, so the window needs no reconnect.
- The host refuses this for a relay that is not signed in, and when the host's own root config sets the key.

## What ahpd has today

- `vscodeRootProperties` declares the keys ahpd has for VS Code ([`code://packages/sdk/src/vscoderootconfig.ts#L63`](../../packages/sdk/src/vscoderootconfig.ts#L63)). `workspaceTrust` is declared in `root.ts` ([`code://packages/sdk/src/host/root.ts#L451`](../../packages/sdk/src/host/root.ts#L451)).
- ahpd declares none of the keys in *What others do*, but for `mcpServers`, which is a daemon key of its own ([`code://packages/server/src/rootconfig.ts#L38`](../../packages/server/src/rootconfig.ts#L38)).
- ahpd still declares the six keys that VS Code dropped: `sessionSyncEnabled`, `sessionCatalogEnabled`, the three `*MultiRootEnabled` keys and `terminalAutoApproveRules`.
- `terminalAutoApproveRules` is read: a pushed value replaces the default terminal rules ([`code://packages/sdk/src/host/spawn.ts#L630-L635`](../../packages/sdk/src/host/spawn.ts#L630-L635)).
- `multipleChatProviders.enabled` is on by default here, where VS Code's is off ([`code://packages/sdk/src/vscoderootconfig.ts#L583-L599`](../../packages/sdk/src/vscoderootconfig.ts#L583-L599)).
- `initialize` says `multipleChatProviders` from the root config alone, and reads no `vscode.multipleChatProviders` flag ([`code://packages/sdk/src/host/handshake.ts#L495`](../../packages/sdk/src/host/handshake.ts#L495)).
- The Pass 8 *Root config* boxes are open ([`code://UPSTREAM.md#L85-L92`](../../UPSTREAM.md#L85-L92)).

## Who writes

| Writer | Files | Effect of the change |
| --- | --- | --- |
| `beorn/main`, at `cffef3dff` | `packages/sdk/src/host/handshake.ts` | It adds a capability of its own to `initialize`. A change to the same lines conflicts. |
| `fork/host-124-shell-integration` and `maycxc/host/124-an-agents-shell-is-a-terminal-the-person-sees`, from 2026-10-27 | `packages/sdk/src/vscoderootconfig.ts` | Not merged, and a month older than this check. |
| [briefs/artifact-integrations.md](artifact-integrations.md) | `githubArtifactMarkReadyIgnoredChecks` | Its integration reads the key that this brief declares. |
| [briefs/a-host-takes-a-sandbox-profile.md](a-host-takes-a-sandbox-profile.md) | `sandboxProfile` | It declares that key, which is in VS Code's sandbox schema, not in `platformRootSchema`. |

## The change

- ahpd declares the keys VS Code added that a window pushes, as the root config decision says, with VS Code's properties.
- ahpd stops declaring the six keys VS Code no longer declares. A pushed value is still kept, as any key is.
- `initialize` reads `vscode.multipleChatProviders`, and turns the gate on before it answers, as VS Code does.
- The title keys stay as they are, with no fix for now (Softov, 2026-11-10).

## Questions for the plan

- The plan must ask Softov whether ahpd keeps reading `terminalAutoApproveRules` once ahpd no longer declares it.
- The plan must ask Softov whether ahpd reads terminal rules from `permissions`, and honours `terminalIgnoreDefaultAutoApproveRules`.
- The plan must ask Softov whether ahpd declares `mcpSamplingAllowedServers`, which the host writes.

## Open points

- Not checked: whether ahpd's daemon key `mcpServers` has the shape of VS Code's `mcpServers`.
