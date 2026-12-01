---
title: A host takes a sandbox profile
created: 2026-12-01
refs:
  - git://da2af9b01 - ahpd main when the facts were checked
  - git://9f04a0193e28 - VS Code main when the facts were checked
  - "[code://packages/computer/src/sandbox.ts#L37-L40](../../packages/computer/src/sandbox.ts#L37-L40) - `SANDBOX_PROPERTY`, the schema of the root `sandbox` key"
  - "[code://packages/computer/src/sandbox.ts#L94-L100](../../packages/computer/src/sandbox.ts#L94-L100) - `sandboxConfiguration`, which declares the root `sandbox` key through the computer plugin"
  - "[code://packages/sdk/src/types/sandbox.ts#L14](../../packages/sdk/src/types/sandbox.ts#L14) - `SANDBOX_ROOT_KEY`"
  - "[code://packages/sdk/src/sandbox.ts#L117-L125](../../packages/sdk/src/sandbox.ts#L117-L125) - `sessionSandboxConfig`: the root values, then the chat's selection, within the floor"
  - "[code://packages/sdk/src/host/sandbox.ts#L258-L263](../../packages/sdk/src/host/sandbox.ts#L258-L263) - a chat's sandbox reads the root `sandbox` key"
  - "[code://packages/sdk/src/host/machines.ts#L567-L572](../../packages/sdk/src/host/machines.ts#L567-L572) - a new session's machine reads the root `sandbox` key"
  - "[code://packages/sdk/src/host/actions.ts#L513-L516](../../packages/sdk/src/host/actions.ts#L513-L516) - a root change of `sandbox` applies every chat's sandbox again"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/sandboxConfigSchema.ts#L73-L78 - `ISandboxProfileAssignment {id, name, sandbox}`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/sandboxConfigSchema.ts#L203-L238 - the `sandboxProfile` property, `getSandboxProfileAssignment` and `resolveRootSandboxConfig`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/sandboxProfiles.ts#L15-L44 - the window reads the profile only when the root schema declares the key, and clears it with `{}`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/sessionSandbox.ts#L18-L35 - `getRootSandboxConfig`, then the chat's own selection
---

# A host takes a sandbox profile

Softov wants ahpd to declare `sandboxProfile` and merge it into the root sandbox (Softov, 2026-11-30).
A VS Code window then shows its sandbox profile picker for an ahpd host.
A profile the window assigns becomes the sandbox that new sessions on the host start from.

## What others do

VS Code added sandbox profiles in `058ee0eea03b`, `66f5c568d2fc` and `723015baec0b`, behind the experimental setting for sandbox profiles.

- The root key `sandboxProfile` holds a copy of a client's profile: `{id, name, sandbox}`. `sandbox` has the same schema as the root `sandbox` key.
- No property of `sandboxProfile` is required. A client writes `{}` to clear it, because a root config change cannot remove a key.
- A value with no `id`, no `name` or no `sandbox` means no profile.
- The last write from any client wins. Every client connected to the host sees the profile.
- `resolveRootSandboxConfig` gives `{...sandbox, ...profile.sandbox}`: a key the profile leaves out keeps the root value.
- A chat's sandbox is that result, then the session's and the chat's own selection, then the managed policy.
- The window reads the profile only when the host's root schema declares `sandboxProfile`. Otherwise it shows no picker for that host.
- The window keeps the last profile it saw per host, to show it while the host is disconnected (`66f5c568d2fc`).
- The sandbox banner can turn on local network access in the assigned profile (`723015baec0b`).

## What ahpd has today

- The root `sandbox` key is declared by the computer plugin, through `sandboxConfiguration` ([`code://packages/computer/src/sandbox.ts#L94-L100`](../../packages/computer/src/sandbox.ts#L94-L100)).
- `sessionSandboxConfig` resolves a chat's sandbox from the root `sandbox` value, then the chat's selection, within the floor ([`code://packages/sdk/src/sandbox.ts#L117-L125`](../../packages/sdk/src/sandbox.ts#L117-L125)).
- Two places read the root `sandbox` key: a chat's sandbox ([`code://packages/sdk/src/host/sandbox.ts#L258-L263`](../../packages/sdk/src/host/sandbox.ts#L258-L263)), and a new session's machine ([`code://packages/sdk/src/host/machines.ts#L567-L572`](../../packages/sdk/src/host/machines.ts#L567-L572)).
- A root change of `sandbox` applies every chat's sandbox again ([`code://packages/sdk/src/host/actions.ts#L513-L516`](../../packages/sdk/src/host/actions.ts#L513-L516)).
- No code in `packages/*/src` names `sandboxProfile`.

## Who writes

| Writer | Files | Effect of the change |
| --- | --- | --- |
| `beorn/main`, at `cffef3dff` | `packages/sdk/src/host/actions.ts`, 11 lines | Not the root sandbox lines. A change near them may conflict. |
| `maycxc` union branches, from 2026-11-01 | `packages/sdk/src/host/actions.ts` | Not merged, and older than this check. |
| Any branch or worktree at `da2af9b01` | `sandbox.ts` of `sdk` and `computer`, `host/sandbox.ts`, `host/machines.ts`, `types/sandbox.ts` | None changes them. |

## The change

- ahpd declares the root key `sandboxProfile {id, name, sandbox}`, beside the root `sandbox` key (Softov, 2026-11-30).
- `{}` clears the profile, and the last write wins (Softov, 2026-11-30).
- New sessions use the root sandbox with the profile's sandbox laid over it, then ahpd's per-chat rules (Softov, 2026-11-30).
- Both places that read the root `sandbox` key read the merged value.

## Questions for the plan

- The plan must ask Softov whether a profile change applies to running chats, or only to new sessions.
- The plan must ask Softov who may write the key on a host with users.

## Open points

- Not checked: whether VS Code's host applies a changed profile to a chat that is already running, or only to new sessions.
