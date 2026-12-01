---
title: A Dev Container environment is a computer
created: 2026-12-01
refs:
  - git://da2af9b01 - ahpd main when the facts were checked
  - git://9f04a0193e28 - VS Code main when the facts were checked
  - "[code://.project/plans/container/20261121-2250-a-dev-container-starts-from-an-image/implemented.md#L36-L40](../../.project/plans/container/20261121-2250-a-dev-container-starts-from-an-image/implemented.md#L36-L40) - *Left for later*: an environment is not a machine of the computer runtime"
  - "[code://.project/plans/container/03-a-dev-container-is-a-computer/plan.md](../../.project/plans/container/03-a-dev-container-is-a-computer/plan.md) - the sibling: a folder's dev container became a computer"
  - "[code://.project/decisions/a-dev-container-owner-is-kept-beside-the-config.md](../../.project/decisions/a-dev-container-owner-is-kept-beside-the-config.md) - a machine the Dev Container CLI made keeps its owner in `computers.json`"
  - "[code://packages/computer/src/environments.ts#L47-L68](../../packages/computer/src/environments.ts#L47-L68) - the labels: VS Code's, and `ahpd.environment.owner`"
  - "[code://packages/computer/src/environments.ts#L184-L223](../../packages/computer/src/environments.ts#L184-L223) - another owner is refused; a volume with no owner is removed only by `root:` or on a host with no users"
  - "[code://packages/computer/src/devcontainer.ts#L1575-L1595](../../packages/computer/src/devcontainer.ts#L1575-L1595) - `connectEnvironment` prepares the environment outside the computer runtime"
  - "[code://packages/computer/src/devcontainer.ts#L1637](../../packages/computer/src/devcontainer.ts#L1637) - `removeEnvironment` acts on Docker alone"
  - "[code://packages/computer/src/plugin.ts#L1758](../../packages/computer/src/plugin.ts#L1758) - the `computer://` resource provider"
  - "[code://packages/computer/src/plugin.ts#L2620-L2632](../../packages/computer/src/plugin.ts#L2620-L2632) - a folder's dev container stops and goes through `made`, which closes its stretch and its `computers.json` entry"
  - "[code://packages/computer/src/owners.ts#L28-L35](../../packages/computer/src/owners.ts#L28-L35) - `computers.json`; a machine with no entry is charged to the host"
  - "[code://packages/sdk/src/host/vscodemethods.ts#L1500-L1533](../../packages/sdk/src/host/vscodemethods.ts#L1500-L1533) - `connectEnvironment` and `removeEnvironment`"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/sessions/providers/remoteAgentHost/browser/devContainerEnvironments.ts#L30 - the window keeps the list of environments, per device
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/sessions/providers/remoteAgentHost/browser/devContainerEnvironments.ts#L142 - the window makes an environment id with `generateUuid()`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/devContainerEnvironments.ts#L20-L22 - the labels VS Code's host finds an environment by
---

# A Dev Container environment is a computer

Softov wants an environment that `vscode/devContainers/connectEnvironment` makes to be registered as a computer (Softov, 2026-11-30).
Then it is listed in `computer://`, ahpw shows it, a session can name it, and its up time is metered.
Every client of the host then sees the same list, which VS Code does not give.

## What others do

- VS Code's window keeps the list of environments itself, under `devContainerAgentHost.environments`, per device and not synced.
- The window makes the id with `generateUuid()`, and asks the host only to connect or to remove one by id.
- VS Code's host finds an environment again only by Docker labels: `vscode.agents.environment=<id>` and `dev.container.volume=true` on the workspace volume.
- So a second device on the same host does not see an environment the first device made.
- No VS Code host method lists environments.

## What ahpd has today

- `connectEnvironment` and `removeEnvironment` are served ([`code://packages/sdk/src/host/vscodemethods.ts#L1500-L1533`](../../packages/sdk/src/host/vscodemethods.ts#L1500-L1533)).
- `environments.ts` uses VS Code's labels and names, and adds `ahpd.environment.owner` on the volume ([`code://packages/computer/src/environments.ts#L47-L68`](../../packages/computer/src/environments.ts#L47-L68)).
- A connect or a removal by another principal than the recorded owner is refused ([`code://packages/computer/src/environments.ts#L184-L223`](../../packages/computer/src/environments.ts#L184-L223)).
- A volume with no owner label can be connected by anyone. Only the host's `root:` connection removes it, or anyone on a host with no users.
- `connectEnvironment` prepares the environment outside the computer runtime ([`code://packages/computer/src/devcontainer.ts#L1575-L1595`](../../packages/computer/src/devcontainer.ts#L1575-L1595)), and a removal acts on Docker alone ([`code://packages/computer/src/devcontainer.ts#L1637`](../../packages/computer/src/devcontainer.ts#L1637)).
- The plan's implemented record names this under *Left for later*: there is no `computers.json` record to close.
- A folder's dev container is a computer already, since plan `container/03`. Its stop and removal go through `made`, which closes its stretch and its `computers.json` entry ([`code://packages/computer/src/plugin.ts#L2620-L2632`](../../packages/computer/src/plugin.ts#L2620-L2632)).
- A machine with no `computers.json` entry is charged to the host ([`code://packages/computer/src/owners.ts#L28-L35`](../../packages/computer/src/owners.ts#L28-L35)).

## Who writes

| Writer | Files | Effect of the change |
| --- | --- | --- |
| Worktree `build-agents-5d39e980`, branch `build/agents/5d39e980` | `packages/computer/test/fixtures/devcontainer.mjs`, `docker.mjs`, `lock.mjs` | The fakes take their lock through one helper. A test for this change uses those fakes, so it starts after that branch merges. |
| `beorn/main` and `maycxc` branches | No file of `packages/computer/src` | None. |
| Any other branch or worktree at `da2af9b01` | `environments.ts`, `devcontainer.ts`, `plugin.ts`, `owners.ts`, `vscodemethods.ts` | None changes them. |

## The change

- An environment that `connectEnvironment` makes is registered in the computer runtime (Softov, 2026-11-30).
- It is listed in `computer://`, shown in ahpw, can be named by a session, and is metered (Softov, 2026-11-30).
- VS Code's `environmentId` and labels stay as they are (Softov, 2026-11-30).
- `removeEnvironment` closes its stretch and its `computers.json` entry, as a folder's dev container does.

## Questions for the plan

- The plan must ask Softov who owns, pays for and sees in `computer://` a volume that VS Code made with no `ahpd.environment.owner` label.
- The plan must ask Softov whether a delete through `computer://` also removes the environment's volumes.
