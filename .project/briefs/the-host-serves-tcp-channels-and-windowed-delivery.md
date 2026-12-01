---
title: The host serves TCP channels and windowed delivery
created: 2026-12-01
refs:
  - git://da2af9b01 - ahpd main when the facts were checked
  - git://9f04a0193e28 - VS Code main when the facts were checked
  - git://e380fa397 - #550, a stalled frame counts what is left
  - git://13b0443cb - #508, a large snapshot keeps its client
  - "[code://packages/sdk/src/host/handshake.ts#L488-L505](../../packages/sdk/src/host/handshake.ts#L488-L505) - the `initialize` result, with no `tcpConnections`"
  - "[code://packages/sdk/src/host/sessionmethods.ts#L757-L780](../../packages/sdk/src/host/sessionmethods.ts#L757-L780) - `subscribe`, which reads no `flowControl`"
  - "[code://packages/sdk/src/rpc.ts#L199-L225](../../packages/sdk/src/rpc.ts#L199-L225) - `behind`, which closes a client that holds more than its limit"
  - "[code://packages/sdk/src/host/limits.ts#L25](../../packages/sdk/src/host/limits.ts#L25) - `CLIENT_QUEUE_BYTES`, 16 MiB"
  - "[code://packages/server/src/wire.ts#L88-L110](../../packages/server/src/wire.ts#L88-L110) - the traffic capture redacts `channel/frame` and `tcp/data`"
  - "[code://docs/sdk/AHP.md#L18-L19](../../docs/sdk/AHP.md#L18-L19) - windowed delivery and the TCP channel are not served"
  - "[code://.project/plans/host/117-ahpd-speaks-ahp-1-1-0/task-06-the-documents-say-1-1-0.md#L28](../../.project/plans/host/117-ahpd-speaks-ahp-1-1-0/task-06-the-documents-say-1-1-0.md#L28) - plan 117 left both out"
  - "[code://UPSTREAM.md#L126](../../UPSTREAM.md#L126) - Pass 7: both experimental, and the window used neither"
  - https://github.com/microsoft/agent-host-protocol/blob/spec/v1.1.0/docs/specification/tcp-channel.md - the TCP channel, AHP 1.1.0, stability 1.0 Early development
  - https://github.com/microsoft/agent-host-protocol/blob/spec/v1.1.0/docs/specification/windowed-delivery.md - windowed delivery, AHP 1.1.0
  - https://github.com/microsoft/agent-host-protocol/blob/spec/v1.1.0/docs/specification/versioning.md - the stability index, with TCP at 1.0
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/agentHostChannel.ts#L41-L45 - state channels use a 1 MiB window and 16 MiB frames
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/agentHostProtocolTransition.ts#L16-L26 - VS Code sends both `maxFrameBytes` and `maximumFrameBytes`, and reads either
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostTcpConnections.ts#L46-L80 - `createTcpConnection` on VS Code's host
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/protocolServerHandler.ts#L1120-L1123 - `tcpConnections` on every connection that is not a relay
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/agentHostTcpSupport.ts#L22-L36 - the window's test for TCP on a connection
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/sessions/contrib/browserView/browser/sessionBrowserNetwork.ts#L245-L252 - the session browser goes through the host's network
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/sessions/providers/remoteAgentHost/browser/remoteAgentHostSessionsProvider.ts#L944-L946 - a remote canvas needs TCP on the connection
---

# The host serves TCP channels and windowed delivery

Softov wants both briefed (Softov, 2026-11-30).
The main case is a dev server in an ahpd computer.
A VS Code window reaches its port through the host, as 1.148 does with its own hosts.
Windowed delivery is the second part.
The window offers it on every channel but the root, and a large snapshot then goes in frames, with credit.

## What others do

### AHP 1.1.0

Both are experimental in AHP 1.1.0.
The TCP channel is at stability 1.0, Early development.
The `flowControl` fields on `subscribe` and `reconnect` are at 1.0 too.

| Part | What the protocol says |
| --- | --- |
| Capability | A host says `tcpConnections: {}` in the `initialize` result. A client must not send `createTcpConnection` without it. |
| `createTcpConnection` | `{channel, host, port}`. The client names the `ahp-tcp:` channel. `host` resolves on the host's network. The errors are `InvalidParams`, `PermissionDenied`, `AlreadyExists` and `TcpConnectionOpenFailed` (`-32012`). |
| Subscribe | A TCP channel always uses windowed delivery, and its state is an `EmptyState`. Only the client and the connection that made it can subscribe. |
| Data | `tcp/data` and `tcp/eof` count against the window. `tcp/reset` does not. |
| Loss | A TCP channel ends with its AHP connection and is never resumed. |
| Security | The host applies its own policy on destinations and checks the resolved address. It limits the connections per client and the time of each step. |
| Windowed delivery | A client offers `flowControl.receive {windowBytes, maxFrameBytes}`. The host accepts with `clientReceive` and `hostReceive`, each value no higher than the offer. A large message goes as `channel/frame` pieces, and the receiver releases data with `channel/credit`. |
| Decline | A host that omits `flowControl` in the result keeps ordinary delivery. |

1.1.0 renamed `maximumFrameBytes` to `maxFrameBytes`.
AHP `upstream/main` at `5c4fd945` does not change either text after `spec/v1.1.0`.

### VS Code

| Change | Commit | What VS Code does |
| --- | --- | --- |
| Windowed state channels | `2b6ab699bce9` | One channel layer carries TCP, sessions, chats, terminals, changesets and automations. The window offers `flowControl` on every state channel but the root. State channels use a 1 MiB window and frames of up to 16 MiB. |
| TCP on every connection | `3958cb571d2e` | The host says `tcpConnections` on every connection that is not a relay. |
| Fast reassembly | `d53200b67b0f` | The window joins the frame pieces once, at the last piece. |
| AHP 1.1.0 | `3baff76c6a8a` | VS Code sends both frame limit names and reads either. |

- VS Code's host refuses a bad target, a channel in use, and a connection past its capacity. It gives a new connection 30 seconds to be subscribed.
- The session browser and the canvases of a remote host reach pages through the host's network, when the connection supports TCP.

## What ahpd has today

- The `initialize` result says no `tcpConnections` ([`code://packages/sdk/src/host/handshake.ts#L488-L505`](../../packages/sdk/src/host/handshake.ts#L488-L505)).
- `subscribe` reads no `flowControl`, so a window falls back to ordinary delivery ([`code://packages/sdk/src/host/sessionmethods.ts#L757-L780`](../../packages/sdk/src/host/sessionmethods.ts#L757-L780)).
- No code in `packages/*/src` names `createTcpConnection`, `tcpConnections`, `flowControl` or `channel/credit`.
- The traffic capture redacts the data of `channel/frame` and `tcp/data` ([`code://packages/server/src/wire.ts#L88-L110`](../../packages/server/src/wire.ts#L88-L110)).
- `docs/sdk/AHP.md` says both are not served ([`code://docs/sdk/AHP.md#L18-L19`](../../docs/sdk/AHP.md#L18-L19)).
- Plan `host/117-ahpd-speaks-ahp-1-1-0`, task 06, left both out.
- A client that holds more than `CLIENT_QUEUE_BYTES`, 16 MiB, behind the message in flight is closed ([`code://packages/sdk/src/rpc.ts#L199-L225`](../../packages/sdk/src/rpc.ts#L199-L225)).
- #508 stops a single large snapshot from closing its client. #550 counts only the unsent part of a stalled frame.
- No code in `packages/computer/src` forwards a port of a computer to a client.

## Who writes

| Writer | Files | Effect of the change |
| --- | --- | --- |
| `beorn/main`, at `cffef3dff` | `handshake.ts`, `sessionmethods.ts`, `rpc.ts`, `admission.ts` | Its `initialize` adds a capability of its own, and its `rpc.ts` changes the send path. A change to the same lines conflicts. |
| `maycxc` union branches, from 2026-11-01 | `sessionmethods.ts` | Not merged, and older than #508. |
| Other worktrees at `da2af9b01` | None of these files | None. |

## The change

- The host serves `createTcpConnection` and the `tcp/*` notifications, and says `tcpConnections` in `initialize`.
- The main case is a dev server in an ahpd computer: a client reaches its port through the host.
- For a session in a computer, a root setting picks where a TCP destination resolves: `computer` or `host` (Softov, 2026-12-01).
- The default is `computer` (Softov, 2026-12-01).
- A remote canvas needs `tcpConnections` too.
- The host accepts `flowControl` on every non-root state channel: sessions, chats, terminals, changesets and automations.
- The host accepts a window of at most 1 MiB and frames of at most 16 MiB, as VS Code's window offers.
- The host reads `maxFrameBytes` and `maximumFrameBytes`, and answers both, while VS Code sends both.
- A client that offers no `flowControl` keeps ordinary delivery, and the bound of #508 and #550 stays for it.
- The traffic capture keeps redacting the channel data.

## Questions for the plan

- The plan must ask Softov which destinations the host allows, and which it refuses.
- The plan must ask Softov for the limits on connections for each client and each person on a host with users.

## Open points

- Not checked: how the 1.148 window offers a forwarded port to the person, and which host and port it sends for a dev server.
