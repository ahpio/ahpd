---
title: A client forwards its Git setup and agents into computers when turned on
created: 2026-12-01
refs:
  - git://da2af9b01 - ahpd main when the facts were checked
  - git://9f04a0193e28 - VS Code main when the facts were checked
  - "[briefs/a-machine-never-holds-the-git-token.md](a-machine-never-holds-the-git-token.md) - the forge token stays on the host side, and a proxy adds it"
  - "[code://packages/computer/src/gitdir.ts#L471-L492](../../packages/computer/src/gitdir.ts#L471-L492) - `seedOf` reads the host's `user.name` and `user.email` for a machine"
  - "[code://packages/computer/src/machinegit.ts#L155-L162](../../packages/computer/src/machinegit.ts#L155-L162) - `configured` writes that identity in the machine, and nothing else of the host's config"
  - "[code://packages/sdk/src/host/shellauth.ts#L17-L30](../../packages/sdk/src/host/shellauth.ts#L17-L30) - the shell authentication helper: a host socket behind a root setting"
  - "[code://packages/sdk/src/vscoderootconfig.ts#L284-L289](../../packages/sdk/src/vscoderootconfig.ts#L284-L289) - `shellAuthentication`, off by default"
  - "[code://packages/server/src/wire.ts#L103-L130](../../packages/server/src/wire.ts#L103-L130) - the traffic capture's replacer, with no forwarding field"
  - "[code://packages/sdk/src/host/handshake.ts#L488-L505](../../packages/sdk/src/host/handshake.ts#L488-L505) - the `initialize` result, where a host says its `_meta` capabilities"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/clientForwardingProtocol.ts#L18-L77 - the `vscode/forwarding/*` methods and their shapes
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentHostClientForwardingMeta.ts#L7-L17 - `vscode.clientForwarding` in `initialize` `_meta`, both ways
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostClientForwarding.ts#L308-L331 - nothing is forwarded while any session is sandboxed; the newest client serves
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostClientForwarding.ts#L367-L373 - the Git credential helper the host writes
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostClientForwarding.ts#L413-L421 - the SSH agent socket, with a fallback to the host's own agent
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostClientForwarding.ts#L436-L449 - a sandboxed session gets only the Git identity
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/ahpJsonlLogger.ts#L463-L475 - the traffic log redacts forwarded data, credentials and Git configuration
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/sessions/providers/remoteAgentHost/REMOTE_AGENT_HOST_SESSIONS_PROVIDER.md#L217 - what a Dev Container gets, and the setting that turns it off
---

# A client forwards its Git setup and agents into computers when turned on

Softov wants VS Code's client forwarding briefed, off by default (Softov, 2026-11-30).
A VS Code window can hand the host its Git configuration, its Git credentials, and its SSH and GPG agents.
In ahpd, the case is a computer where the agent runs `git push` or signs a commit.
The brief holds a security review, because the user's credentials cross the wire and reach processes in the computer.

## What others do

### The protocol

VS Code added client forwarding in `4b0f053e952d`, `6d819674258f` and `adf84acb33e9`.
A client says `vscode.clientForwarding: true` in `initialize` `_meta`, and a host that serves it answers the same key.
The host then asks the client, and data goes both ways.

| Method | Direction | What it carries |
| --- | --- | --- |
| `vscode/forwarding/describe` | Host to client | What the client offers: `gitConfig`, `gitCredentials`, `sshAgent`, `gpgAgent`, `keyboxd` |
| `vscode/forwarding/open` | Host to client | `{connection, socket}`: connects one of the client's agents, `ssh-agent`, `gpg-agent` or `keyboxd` |
| `vscode/forwarding/data` | Both | `{connection, data}`, base64, with no flow control |
| `vscode/forwarding/close` | Both | `{connection}` |
| `vscode/forwarding/gitCredential` | Host to client | `{operation: get, store or erase, input}`, answered `{gitCredential}`, the output of a credential helper |
| `vscode/forwarding/gpgKeys` | Host to client | The client's GPG public keys, certificates and owner trust |
| `vscode/forwarding/gitConfig` | Host to client | The client's Git identity, and its global configuration with the files it names |

### VS Code's host

- The Dev Container launcher starts the host with `--client-forwarding` (`6d819674258f`).
- The host sets `SSH_AUTH_SOCK` and a Git credential helper for the processes it starts.
- The newest client that offers a thing serves it. Without one, the SSH agent falls back to the host's own agent.
- The host copies the client's Git configuration where it has none of its own.
- Nothing is forwarded while any session on the host is sandboxed, because all its processes share one environment. A sandboxed session gets only the Git user name and email.
- A credential that arrives after a session turned the sandbox on is dropped.
- The window turns it off with `chat.agentHost.devContainer.credentialForwarding.enabled`, an experimental setting.
- The traffic log redacts `vscode/forwarding/data`, the `input` of `gitCredential`, and the `gitCredential` and `gitGlobalConfig` results.
- Docker credentials, displays and ports are not forwarded.

## What ahpd has today

- No code in `packages/*/src` names `clientForwarding` or `vscode/forwarding`.
- A machine gets the host's `user.name` and `user.email`, and nothing else of the host's Git configuration ([`code://packages/computer/src/machinegit.ts#L155-L162`](../../packages/computer/src/machinegit.ts#L155-L162)).
- No git or forge token reaches a machine, as [briefs/a-machine-never-holds-the-git-token.md](a-machine-never-holds-the-git-token.md) says.
- Shell authentication is the nearest sibling: a host socket and helper, behind the root setting `shellAuthentication`, off by default ([`code://packages/sdk/src/host/shellauth.ts#L17-L30`](../../packages/sdk/src/host/shellauth.ts#L17-L30)).
- The traffic capture redacts the `authenticate` token and the shell authentication answer, but no forwarding field ([`code://packages/server/src/wire.ts#L103-L130`](../../packages/server/src/wire.ts#L103-L130)).

## Security review

| Risk | Fact |
| --- | --- |
| A token in the computer | A credential helper answers `git credential fill` with the password in clear. Any process in the computer can run it while forwarding is on. This is the opposite of the rule in `a-machine-never-holds-the-git-token.md`. |
| An agent that signs | A forwarded SSH or GPG agent signs anything a process in the computer asks for, while the client is connected. |
| Copied configuration | A global Git configuration can name a helper, a hook path or an include, which then runs in the computer. |
| Several persons on one host | VS Code's host serves the newest client that offers a thing. On an ahpd host with users, that client can belong to another person than the session's owner. |
| Sandboxed sessions | VS Code forwards nothing while any session on its host is sandboxed. ahpd runs chats with and without the sandbox on one host. |
| The capture | A forwarded credential, a Git configuration and agent data are in the traffic capture unless the replacer redacts them. |
| Remote computers | A computer on another box gets the user's agents across that box's network path. |

## Who writes

| Writer | Files | Effect of the change |
| --- | --- | --- |
| `beorn/main`, at `cffef3dff` | `packages/sdk/src/host/handshake.ts` | It adds a capability of its own to `initialize` `_meta`. A change to the same lines conflicts. |
| Any branch or worktree at `da2af9b01` | `packages/server/src/wire.ts` | None changes it. The forwarding redaction goes in its replacer. |
| Any branch or worktree at `da2af9b01` | `packages/computer/src/machinegit.ts`, `gitdir.ts`, `packages/sdk/src/host/shellauth.ts` | None changes them. |

## The change

- ahpd serves `vscode.clientForwarding` and asks the client through `vscode/forwarding/*`, into computers (Softov, 2026-11-30).
- One root setting turns it on, and it is off by default (Softov, 2026-11-30).
- Nothing is forwarded while any session on the host is sandboxed, as in VS Code (Softov, 2026-11-30).
- Only the clients of the session's owner may serve forwarding for that session, not VS Code's newest client (Softov, 2026-12-01).
- The traffic capture redacts the forwarded credentials, the Git configuration and the agent data (Softov, 2026-11-30).
- The security review in *Security review* is part of the plan, and each risk gets an answer before the build.

## Questions for the plan

- The plan must ask Softov which rule wins for each computer: forwarding, or the token proxy that the host holds.
- The plan must ask Softov whether the setting is for root only, or for each person.

## Open points

- Not checked: which processes of an ahpd computer would get `SSH_AUTH_SOCK` and the credential helper: an agent's commands by `docker exec`, or a nested `ahpd --stdio` too.
- Not checked: how a socket in a container or a VM reaches the host's forwarding socket.
- Not checked: whether a 1.148 window offers forwarding to a host it did not start, such as an ahpd host it connects to.
