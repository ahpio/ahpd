---
title: A removed person loses live access
created: 2026-12-01
refs:
  - git://da2af9b01 - the commit of ahpd the facts were checked at
  - git://9f04a0193e28 - the commit of VS Code the facts were checked at
  - git://04aa08292 - beorn's fork closes a removed person's socket with 4403 `principal-removed` and refuses their queued work
  - git://c3b258baf - beorn's fork keeps the principal that queued a turn and reads its standing again before the turn starts
  - git://331c13ae0 - beorn's fork changes the `ahpd user rm` text and the revocation row of the docs
  - git://159ecd2ad - beorn's fork: a joined node asks the hub whether the person who queued work still stands
  - git://fb2e8b6fc - beorn's fork holds pending work while the hub's answer is unconfirmed, and checks steering too
  - git://0c4810bb4 - beorn's fork retries held work on a bounded clock and shows a waiting status
  - git://c144eb6de - beorn's fork refuses queued work that a hub without the check relays
  - "[code://packages/sdk/src/types/users.ts#L106-L115](../../packages/sdk/src/types/users.ts#L106-L115) - `standing`, which a removed person answers false"
  - "[code://packages/sdk/src/host/admission.ts#L376-L384](../../packages/sdk/src/host/admission.ts#L376-L384) - a command is refused `-32007` once `standing()` is false"
  - "[code://packages/sdk/src/host/actions.ts#L192-L197](../../packages/sdk/src/host/actions.ts#L192-L197) - a dispatched action is refused once `standing()` is false"
  - "[code://packages/sdk/src/host.ts#L718-L726](../../packages/sdk/src/host.ts#L718-L726) - `broadcast`, which sends to every subscribed connection and reads no standing"
  - "[code://packages/sdk/src/host.ts#L2077-L2087](../../packages/sdk/src/host.ts#L2077-L2087) - the users watch, opened only for `users_changed` listeners or agent owners"
  - "[code://packages/sdk/src/host/queuedrain.ts#L33-L36](../../packages/sdk/src/host/queuedrain.ts#L33-L36) - `Sender`, which keeps the connection and the owner, not the principal"
  - "[code://packages/sdk/src/host/queuedrain.ts#L239-L245](../../packages/sdk/src/host/queuedrain.ts#L239-L245) - the drain starts a queued turn with no standing check"
  - "[code://packages/sdk/src/host/queuedrain.ts#L268-L275](../../packages/sdk/src/host/queuedrain.ts#L268-L275) - `enqueue`, which relays a queued message to the host that runs the chat"
  - "[code://packages/sdk/src/host/queuedrain.ts#L162-L164](../../packages/sdk/src/host/queuedrain.ts#L162-L164) - a relayed chat is not drained here, so the host inside drains it"
  - "[code://packages/sdk/src/host/lifecycle.ts#L2333-L2356](../../packages/sdk/src/host/lifecycle.ts#L2333-L2356) - `beginOrRun`, which every turn passes, with no standing check"
  - "[code://packages/sdk/src/sessions/nested.ts#L543](../../packages/sdk/src/sessions/nested.ts#L543) - the hub's client id on the host inside, `ahpd-nested-<id>`"
  - "[code://packages/sdk/src/sessions/nested.ts#L1322-L1330](../../packages/sdk/src/sessions/nested.ts#L1322-L1330) - the hub answers no request of the host inside"
  - "[code://packages/sdk/src/sessions/nested.ts#L1693-L1702](../../packages/sdk/src/sessions/nested.ts#L1693-L1702) - the hub carries a steering message to the host inside"
  - "[code://packages/sdk/src/listen.ts#L736](../../packages/sdk/src/listen.ts#L736) - a `--stdio` host takes its one connection as root"
  - "[code://packages/server/src/commands/join.ts#L222](../../packages/server/src/commands/join.ts#L222) - a joined node starts its host with `--stdio`"
  - "[code://packages/server/src/commands/user.ts#L221](../../packages/server/src/commands/user.ts#L221) - `ahpd user rm` says \"Their socket stays open\""
  - "[code://docs/sdk/AUTHENTICATION.md#L24](../../docs/sdk/AUTHENTICATION.md#L24) - the docs' revocation row"
  - "[code://.project/plans/container/05-p10-a-host-joins-a-hub/task-02-a-joined-socket-is-a-nested-host.md](../plans/container/05-p10-a-host-joins-a-hub/task-02-a-joined-socket-is-a-nested-host.md) - a joined node is a nested host to the hub"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/chatContributions/queueDrain/queueDrainContribution.ts#L172-L183 - VS Code keeps a queued sender's credential source and retries on its change
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/chatContributions/queueDrain/queueDrainContribution.ts#L326-L361 - VS Code resolves the credentials just before a queued turn starts, and keeps the message pending without them
---

# A removed person loses live access

Softov wants a person removed from the users file to lose what they can still do right now, not only what they do next.
Today ahpd refuses each new command from a removed person, but their socket stays open and their subscriptions still receive every update.
A turn they queued before the removal still starts, on this host and on a joined node.
The goal is that removal closes the person's live connections, and that work they queued starts only while they still stand.

## What others do

### beorn's fork

beorn's fork closes the gap in two parts.

On the host:

- `git://04aa08292`: the users watch also opens while a signed-in person is connected. On each change of the file, it closes the socket of every connection whose principal no longer stands.
  - The close code is 4403 with the reason `principal-removed`, on Bun, Deno and Node. A connection that closes this way releases its subscriptions through the normal close path.
  - A shared turn that already runs goes on.
  - A queued turn whose sender no longer stands ends as `rejected`, with `errorType` `principal-removed`, and the drain goes on to the next message.
- `git://c3b258baf`: the queue keeps the principal that queued each message. `beginOrRun` reads its standing at the start and again just before the backend gets the turn, after any relaunch.
- `git://331c13ae0`: `ahpd user rm` says "Removed <id>. Their credentials are revoked." The docs' revocation row says that removal closes the person's live connections.

On a joined node, the host inside gets the hub's root connection as sender, so it cannot read the person:

- `git://159ecd2ad`: the hub offers an `x-ahpd/standing-check` request in the `_meta` of `initialize`. The node asks the hub, with the session and the queued message id, before a queued message starts.
  - The hub keeps the source of each relayed message and answers `admit`, `principal-removed` or `queued-origin-unknown`.
  - A reopened session starts with no sources from its old transport.
- `git://fb2e8b6fc`: a hub that cannot be reached, or that answers in a wrong shape, leaves the message pending. A steering message is checked before it reaches a running turn.
- `git://0c4810bb4`: one check asks at most three times, after 0 ms, 250 ms and 1 s, each with a limit of 2 s. Held work drains again after 30 s and 120 s, and when the same hub connection initializes again. The chat shows the activity "Waiting for the hub to confirm standing".
- `git://c144eb6de`: a node refuses queued work from a hub that does not offer the check, as `hub-no-standing-capability`.

### VS Code's agent host

- VS Code's host has no people, so it has no removed person and no close for one.
- Its queue drain keeps the credential source of each queued message's sender, and drains again when that source changes ([`queueDrainContribution.ts`](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/chatContributions/queueDrain/queueDrainContribution.ts#L172-L183)).
- Just before a queued turn starts, it resolves the sender's credentials. With none, the message stays pending until the sender signs in ([`queueDrainContribution.ts`](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/chatContributions/queueDrain/queueDrainContribution.ts#L326-L361)).
- So VS Code asks about the sender at the moment a queued turn starts, not at the moment it was queued.

## What ahpd has today

### On one host

- A principal has `standing()`, which a person removed from the users file answers false ([`code://packages/sdk/src/types/users.ts#L106-L115`](../../packages/sdk/src/types/users.ts#L106-L115)).
- A command from a removed person is refused with `-32007` "Sign in to use this host" ([`code://packages/sdk/src/host/admission.ts#L376-L384`](../../packages/sdk/src/host/admission.ts#L376-L384)). A dispatched action is refused the same way ([`code://packages/sdk/src/host/actions.ts#L192-L197`](../../packages/sdk/src/host/actions.ts#L192-L197)).
- Nothing closes the socket. `broadcast` sends each update to every connection subscribed to the channel, and reads no standing ([`code://packages/sdk/src/host.ts#L718-L726`](../../packages/sdk/src/host.ts#L718-L726)).
- The users watch opens only when a plugin listens for `users_changed` or the host has agent owners ([`code://packages/sdk/src/host.ts#L2077-L2087`](../../packages/sdk/src/host.ts#L2077-L2087)). It closes no connection.
- `ahpd user rm` says "Removed <id>. Their socket stays open; their next connection is refused." ([`code://packages/server/src/commands/user.ts#L221`](../../packages/server/src/commands/user.ts#L221)). The docs say the same ([`code://docs/sdk/AUTHENTICATION.md#L24`](../../docs/sdk/AUTHENTICATION.md#L24)).
- No `principal-removed` and no close code 4403 exist in `packages/sdk/src`.

### A queued turn

- The drain keeps each queued message's sender as its connection and owner, not its principal ([`code://packages/sdk/src/host/queuedrain.ts#L33-L36`](../../packages/sdk/src/host/queuedrain.ts#L33-L36)).
- The drain starts the turn with `beginOrRun` and reads no standing ([`code://packages/sdk/src/host/queuedrain.ts#L239-L245`](../../packages/sdk/src/host/queuedrain.ts#L239-L245)).
- `beginOrRun` is the road every turn takes, and it checks only that the host is not closing ([`code://packages/sdk/src/host/lifecycle.ts#L2333-L2356`](../../packages/sdk/src/host/lifecycle.ts#L2333-L2356)).
- So a message queued before the removal starts a turn after it.

### On a joined node

- A joined node is a nested host to the hub ([`task-02-a-joined-socket-is-a-nested-host.md`](../plans/container/05-p10-a-host-joins-a-hub/task-02-a-joined-socket-is-a-nested-host.md)). The node starts its host with `--stdio` ([`code://packages/server/src/commands/join.ts#L222`](../../packages/server/src/commands/join.ts#L222)).
- A `--stdio` host takes its one connection as root ([`code://packages/sdk/src/listen.ts#L736`](../../packages/sdk/src/listen.ts#L736)). On the node, the sender of every relayed message is the hub, as `ahpd-nested-<id>` ([`code://packages/sdk/src/sessions/nested.ts#L543`](../../packages/sdk/src/sessions/nested.ts#L543)).
- The hub relays a queued message to the node at once ([`code://packages/sdk/src/host/queuedrain.ts#L268-L275`](../../packages/sdk/src/host/queuedrain.ts#L268-L275)), and does not drain a relayed chat itself ([`code://packages/sdk/src/host/queuedrain.ts#L162-L164`](../../packages/sdk/src/host/queuedrain.ts#L162-L164)).
- The hub carries a steering message to the node in the same way ([`code://packages/sdk/src/sessions/nested.ts#L1693-L1702`](../../packages/sdk/src/sessions/nested.ts#L1693-L1702)).
- The hub answers no request of the node ([`code://packages/sdk/src/sessions/nested.ts#L1322-L1330`](../../packages/sdk/src/sessions/nested.ts#L1322-L1330)). So the node has no way to ask about the person.

## Who writes

- No worktree of `/github/ahpd` has uncommitted changes to `rpc.ts`, `host.ts`, `queuedrain.ts`, `lifecycle.ts`, `nested.ts`, `handshake.ts` or `user.ts`.
- Branch `acp/20261128-2009-an-acp-agent-shows-its-own-work` changes `host.ts`. Its plan is `planned`. The change touches the users watch, not its code.
- Branch `host/20261101-0329-maycxc-union`, `fork/host-124-shell-integration` and the `maycxc` branches from 2026-10-27 to 2026-11-02 change `host.ts`, `lifecycle.ts`, `nested.ts` or `handshake.ts`. They are older than 0.16.
- Plan `host/20261130-2040-an-agent-turned-off-stays-off` changed `queuedrain.ts` and `nested.ts`, and its `implemented.md` exists. The new check sits beside its own check of a turned-off agent.
- Plan `host/20261129-0131-a-plugin-session-is-reserved-before-it-starts` is `planned` and changes `lifecycle.ts`. The recheck in `beginOrRun` meets it there.
- Plans `host/20261128-2009-a-large-snapshot-keeps-its-client` and `host/20261130-2040-a-stalled-frame-counts-what-is-left` changed `rpc.ts`, and each `implemented.md` exists. A close with a code goes through the same `close` of the peer.
- beorn's fork carries all eight commits in these files. A port is written again in ahpd from his code, so his next merge of ahpd meets the same lines.

## The change

- When the users file changes, the host closes the socket of each connection whose person no longer stands, with close code 4403 and reason `principal-removed`.
- The close releases the connection's subscriptions through the normal close path.
- A turn that already runs goes on.
- The drain keeps the principal that queued each message. `beginOrRun` reads its standing at the start, and again just before the backend gets the turn.
- A queued turn whose sender no longer stands ends as `rejected`, with `errorType` `principal-removed`, and the drain goes on to the next message.
- On a joined node, the node asks the hub whether the sender of a queued or steering message still stands, before the message starts.
- The hub answers from the source it kept for that message: admitted, removed, or unknown.
- Work that the hub has not confirmed stays pending, with a waiting status and a bounded number of retries.
- `ahpd user rm` and the docs say that removal closes the person's live connections.

## Questions for the plan

- The plan must ask Softov whether a node refuses queued work from an older hub that lacks the check.
- The plan must ask Softov for the retry and hold timings of work that the hub has not confirmed.
- The plan must ask Softov whether a role change, not only a removal, also drops the person's subscriptions.

## Open points

- Not checked: what ahpc, ahpw and VS Code do on close code 4403, and whether they try to connect again.
- Not checked: whether a plugin's own connection, whose principal is the plugin, can answer `standing()` false.
- Not checked: whether a person whose role changes, but who is not removed, keeps subscriptions that the new role does not cover.
