---
title: A host can keep a client that ignores ping
created: 2026-11-28
refs:
  - git://6e9bf9a94 - main when the facts were checked
  - "[code://packages/sdk/src/liveness.ts#L1-L17](../../packages/sdk/src/liveness.ts#L1-L17) - the liveness check, VS Code's `ProtocolLivenessMonitor`, with its 10 s ping and 20 s close"
  - "[code://.project/plans/host/20261121-0555-the-host-watches-its-clients-and-stays-awake/plan.md](../../.project/plans/host/20261121-0555-the-host-watches-its-clients-and-stays-awake/plan.md) - the built plan that chose VS Code's ping and close"
  - https://github.com/microsoft/vscode/blob/ddbdd50a9ed1/src/vs/platform/agentHost/common/protocolLivenessMonitor.ts - VS Code's monitor, which closes a silent client
---

# A host can keep a client that ignores ping

The host closes a client that stays silent after a ping, as VS Code's host does, unless its owner sets it to keep such clients.
Today every client that answers nothing for 20 s after a ping is closed.
A client that does not answer `ping`, and sends nothing while idle, is closed 30 s after it went quiet.
The goal: a root config setting chooses between closing such a client and keeping it, and its default does what VS Code does.

## What others do

VS Code's host pings a client that sent nothing for 10 s, and closes it when it is still silent 20 s later. A host under load waits before it closes.

## What ahpd has today

- `liveness.ts` is VS Code's monitor: `CLIENT_PING_INTERVAL` 10 s and `CLIENT_LIVENESS_TIMEOUT` 20 s. Any data from the client resets the wait.
- The ping is a request `ping` on the root channel. A client that refuses it with `MethodNotFound` has still sent data, and stays.
- A client that neither answers nor sends anything is closed. No setting changes that.

## Who writes

No open PR on ahpio/ahpd and no other session's worktree changes `packages/sdk/src/liveness.ts` at 6e9bf9a94.

## The change

- A root config key chooses what the host does with a silent client: `close` or `keep`. Its default is `close`, as VS Code does. (Softov, 2026-11-28: "default as vscode does")
- With `keep`, the host still pings, and logs once per connection that a client stayed silent, but does not close it.
- A connection that the socket itself reports closed is closed with either value.
