---
title: Dev Containers answer the rest of VS Code
created: 2026-12-01
refs:
  - git://da2af9b01 - ahpd main when the facts were checked
  - git://9f04a0193e28 - VS Code main when the facts were checked
  - "[briefs/a-dev-container-environment-is-a-computer.md](a-dev-container-environment-is-a-computer.md) - the sibling brief on environments"
  - "[code://packages/sdk/src/host/handshake.ts#L660-L668](../../packages/sdk/src/host/handshake.ts#L660-L668) - the host says `vscode.devContainers` and `vscode.devContainerEnvironments` only"
  - "[code://packages/sdk/src/host/vscodemethods.ts#L1481-L1491](../../packages/sdk/src/host/vscodemethods.ts#L1481-L1491) - `connect`, which reads no `requireRunning` and no `engine`"
  - "[code://packages/sdk/src/host/vscodemethods.ts#L730-L739](../../packages/sdk/src/host/vscodemethods.ts#L730-L739) - the notices the host sends: relay data, `userState`, `sandboxSupport`, output"
  - "[code://packages/computer/src/devcontainer.ts#L48](../../packages/computer/src/devcontainer.ts#L48) - `ahpd.devcontainer.folder`, the label ahpd finds its own folder containers by"
  - "[code://packages/computer/src/devcontainer.ts#L255-L261](../../packages/computer/src/devcontainer.ts#L255-L261) - `devcontainer.local_folder`, read only for a container made before the id labels"
  - "[code://packages/computer/src/userstate.ts#L16](../../packages/computer/src/userstate.ts#L16) - the user state script, read against VS Code `ddbdd50a9ed1`"
  - "[code://packages/computer/src/userstate.ts#L37-L38](../../packages/computer/src/userstate.ts#L37-L38) - `STATE_LAYOUT_VERSION = '1'`"
  - "[code://.project/decisions/dev-containers-need-allowed-folders-on-a-host-with-users.md](../../.project/decisions/dev-containers-need-allowed-folders-on-a-host-with-users.md) - the users-directory rule for folder containers"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/agentHostExtensionProtocol.ts#L50-L82 - `getEngines`, `listFolderContainers`, `connectFailure`, and `requireRunning` and `engine` on `connect`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/agentHostExtensionProtocol.ts#L83-L116 - the `userState` fields and the `connectFailure` stages
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/devContainerAgentHostService.ts#L1378-L1412 - `listFolderContainers` filters by `devcontainer.local_folder` and `devcontainer.config_file`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/devContainerState.ts#L17-L38 - layout version 2, its connected marker and its skip reasons
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/sessions/providers/remoteAgentHost/REMOTE_AGENT_HOST_SESSIONS_PROVIDER.md#L245-L259 - folder discovery, environments and the handoff
---

# Dev Containers answer the rest of VS Code

VS Code main added four parts to the Dev Container surface that ahpd does not serve.
This brief lists them so a plan can serve each in VS Code's names and shapes.
It is the sibling of [briefs/a-dev-container-environment-is-a-computer.md](a-dev-container-environment-is-a-computer.md), split from it because each is a separate feature.

## What others do

| Part | Commits | What VS Code does |
| --- | --- | --- |
| Folder containers | `e955167ede0e`, `5f6f4d9b6fcb` | `vscode/devContainers/listFolderContainers`, behind `vscode.devContainerFolderContainers`, answers `[{folder, running, engine?}]`. The host lists containers that carry both `devcontainer.local_folder` and `devcontainer.config_file`. The window connects a running one of a trusted folder with `requireRunning: true`, so nothing is started or made. |
| Engines | `50f134d21fee` | `vscode/devContainers/getEngines {workspaceFolder?, environmentId?}`, behind `vscode.devContainerEngines`, answers `{available, existing?}`. `connect` and `connectEnvironment` take `engine`, `docker` or `wslc`. A host without the capability is taken as Docker only. |
| Connect failure | `62a073e7decc`, `364ad41413ed` | `vscode/devContainers/connectFailure {connectionId, stage}`. The stage is `readConfig`, `prepare`, `mount`, `up`, `link`, `userCommands`, `agentHostStart`, `connect` or `timeout`. The window explains the failure from it. |
| User state, version 2 | `142ebcfcc463`, `d0a658e1853a`, `b38839f0d968`, `87768b9bb35b` | Each container user gets `/vscode-state/<uid>/`, owned by root with mode 750, under `.vscode-state` with mode 711. The script moves the version 1 folders to their owner's folder and removes links through untrusted state. It links only in home folders the user owns, and marks a linked container with `/.vscode-state-connected`. `userState` carries more fields. |

The 1.148 handoff is a client tool, `create_dev_container`, with the skill `dev-container-handoff`, behind `chat.agentHost.devContainer.handoff.enabled`.
The tool makes an environment through `connectEnvironment` on the host that the calling session runs on.
It waits up to 30 seconds until `create_remote_session` could start there.

## What ahpd has today

- The host says `vscode.devContainers` and `vscode.devContainerEnvironments` only ([`code://packages/sdk/src/host/handshake.ts#L660-L668`](../../packages/sdk/src/host/handshake.ts#L660-L668)).
- `connect` reads no `requireRunning` and no `engine` ([`code://packages/sdk/src/host/vscodemethods.ts#L1481-L1491`](../../packages/sdk/src/host/vscodemethods.ts#L1481-L1491)).
- No code in `packages/*/src` names `listFolderContainers`, `getEngines`, `connectFailure` or `wslc`.
- The host sends `userState` and `sandboxSupport`, and no `connectFailure` ([`code://packages/sdk/src/host/vscodemethods.ts#L730-L739`](../../packages/sdk/src/host/vscodemethods.ts#L730-L739)).
- ahpd finds its own folder containers by `ahpd.devcontainer.folder` ([`code://packages/computer/src/devcontainer.ts#L48`](../../packages/computer/src/devcontainer.ts#L48)). It reads `devcontainer.local_folder` only for a container made before the id labels ([`code://packages/computer/src/devcontainer.ts#L255-L261`](../../packages/computer/src/devcontainer.ts#L255-L261)).
- The user state script was read against VS Code `ddbdd50a9ed1`, and its layout is version 1 ([`code://packages/computer/src/userstate.ts#L37-L38`](../../packages/computer/src/userstate.ts#L37-L38)). None of the version 2 skip reasons is in `packages/computer/src`.
- ahpd serves `connectEnvironment`, which the 1.148 handoff tool calls. No check by hand against a 1.148 window is recorded.

## Who writes

| Writer | Files | Effect of the change |
| --- | --- | --- |
| Worktree `build-agents-5d39e980`, branch `build/agents/5d39e980` | `packages/computer/test/fixtures/devcontainer.mjs`, `docker.mjs`, `lock.mjs` | The fakes take their lock through one helper. Tests for this change use those fakes, so they start after that branch merges. |
| `beorn/main`, at `cffef3dff` | `packages/sdk/src/host/handshake.ts` | It adds a capability of its own to `initialize` `_meta`. A change to the same lines conflicts. |
| Any other branch or worktree at `da2af9b01` | `vscodemethods.ts`, `devcontainer.ts`, `userstate.ts` | None changes them. |

## The change

- ahpd serves `listFolderContainers` from the containers it finds by its labels, and honours `requireRunning` on `connect`.
- The users-directory rule applies to `listFolderContainers` as it applies to `connect`.
- ahpd serves `getEngines`, and answers Docker only.
- ahpd sends `connectFailure` with the stage where its connect fails.
- ahpd's user state script moves to the version 2 layout, so a volume that a 1.148 window made reads the same here.
- A check by hand runs the 1.148 `create_dev_container` handoff against an ahpd host. It is a file in `.project/pending/` when it is due.

## Questions for the plan

- The plan must ask Softov whether `listFolderContainers` lists containers made by hand, or only the containers that ahpd made.

## Open points

- Not checked: which of ahpd's connect steps map to which `connectFailure` stage.
- Not checked: what the version 2 script does with a volume that holds folders of both layouts.
