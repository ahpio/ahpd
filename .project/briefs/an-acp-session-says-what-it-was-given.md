---
title: An ACP session says what it was given
created: 2026-12-01
refs:
  - git://da2af9b01 - the commit of ahpd the facts were checked at
  - git://861b34309 - beorn's fork keeps the `_meta` of the ACP answer that opened the conversation, on the session state
  - git://8d79ff977 - beorn's fork says on the session's `_meta` whether the host's tools were offered, as `ahpd/hostTools`
  - "git://923c7472e - beorn's fork logs a session whose client declared tools that `hostTools: false` left out"
  - git://47af0c017 - beorn's fork counts the ACP updates it did not draw, as `ahpd/unshownUpdateCount`
  - "[code://packages/agent-acp/src/session/opening.ts#L827-L886](../../packages/agent-acp/src/session/opening.ts#L827-L886) - the fork, resume, load and new answers: the session id, modes, config options and models are read, and `_meta` is not"
  - "[code://packages/agent-acp/src/session/opening.ts#L310-L403](../../packages/agent-acp/src/session/opening.ts#L310-L403) - `serversFor` decides whether the host's tools go to the server"
  - "[code://packages/agent-acp/src/session/opening.ts#L372](../../packages/agent-acp/src/session/opening.ts#L372) - `hostTools` off, or a host with no tools server, leaves the tools out and says nothing"
  - "[code://packages/agent-acp/src/session/opening.ts#L380](../../packages/agent-acp/src/session/opening.ts#L380) - an endpoint that cannot open leaves the tools out and says nothing"
  - "[code://packages/agent-acp/src/session.ts#L266-L299](../../packages/agent-acp/src/session.ts#L266-L299) - agent-acp's `sessionState` carries no `_meta`"
  - "[code://packages/sdk/src/host/facts.ts#L423-L429](../../packages/sdk/src/host/facts.ts#L423-L429) - `agentMeta` reads the backend's `_meta` off its session state"
  - "[code://packages/sdk/src/host/facts.ts#L478-L490](../../packages/sdk/src/host/facts.ts#L478-L490) - the host lays its own keys over the backend's, and its keys win a clash"
  - "[code://packages/sdk/src/host/facts.ts#L34](../../packages/sdk/src/host/facts.ts#L34) - `ahpd.pullRequests`, a key of ahpd's own spelt with `ahpd.`"
  - "[code://packages/agent-acp/src/session/handlers.ts#L232-L233](../../packages/agent-acp/src/session/handlers.ts#L232-L233) - an update for another ACP session id is dropped"
  - "[code://packages/agent-acp/src/session/handlers.ts#L286-L291](../../packages/agent-acp/src/session/handlers.ts#L286-L291) - an update outside a turn opens a turn of the agent's own (#516)"
  - "[code://packages/agent-acp/src/session/opening.ts#L683-L691](../../packages/agent-acp/src/session/opening.ts#L683-L691) - an update from a server the session let go of is dropped (#549)"
  - "npm://@agentclientprotocol/sdk@1.8.0 - `dist/schema/types.gen.d.ts`: `NewSessionResponse`, `LoadSessionResponse`, `ResumeSessionResponse` and `ForkSessionResponse` each carry `_meta`"
  - https://github.com/microsoft/agent-host-protocol/blob/v1.1.0/types/channels-session/state.ts#L250-L257 - `SessionState._meta`, provider-specific keys a client may read
  - https://github.com/microsoft/agent-host-protocol/blob/v1.1.0/types/channels-session/actions.ts#L627-L638 - `session/metaChanged` replaces the session's `_meta` whole
---

# An ACP session says what it was given

A client that opens an ACP session cannot see what the session got at its start.
It cannot see what the ACP server said when it opened the conversation.
It cannot see whether the host's own tools were offered to the server, nor why not.
The goal is that an ACP session's state carries these facts, so a client can act on them without the daemon's log.

## What others do

- beorn's fork keeps the `_meta` of the answer that opened the conversation: `session/new`, `session/load`, `session/resume` or `session/fork` (`git://861b34309`).
  It serves that map unchanged on the session state.
  A bridge that resumes a transcript says so there, and a client that moves a conversation reads it as proof.
- beorn's fork adds `ahpd/hostTools` to the session's `_meta` (`git://8d79ff977`).
  It is `{ available: true }`, or `{ available: false, reason }` with the reason the tools were left out.
  A host that offers no tools adds no key.
- beorn's fork logs a session whose client declared tools that `hostTools: false` or a missing endpoint left out (`git://923c7472e`).
- beorn's fork counts the ACP updates it did not draw, as `ahpd/unshownUpdateCount` (`git://47af0c017`).
  The count starts at zero with each server process.
- AHP's `SessionState._meta` holds provider-specific keys a client may read, and `session/metaChanged` replaces it whole.

## What ahpd has today

- In ACP SDK 1.8.0, each of the four opening answers carries `_meta`.
- agent-acp reads the session id, the modes, the config options and the models from the opening answer, and drops its `_meta` ([`code://packages/agent-acp/src/session/opening.ts`](../../packages/agent-acp/src/session/opening.ts#L827-L886)).
- agent-acp's session state carries no `_meta` ([`code://packages/agent-acp/src/session.ts`](../../packages/agent-acp/src/session.ts#L266-L299)).
  The host reads a backend's `_meta` off its session state and lays its own keys over it ([`code://packages/sdk/src/host/facts.ts`](../../packages/sdk/src/host/facts.ts#L423-L429), [`code://packages/sdk/src/host/facts.ts`](../../packages/sdk/src/host/facts.ts#L478-L490)).
- `serversFor` decides whether the host's tools go to the server ([`code://packages/agent-acp/src/session/opening.ts`](../../packages/agent-acp/src/session/opening.ts#L310-L403)).
  It logs a server that takes no MCP over HTTP, and a machine that cannot reach the daemon.
- It logs nothing when `hostTools` is off or the host has no tools server ([`code://packages/agent-acp/src/session/opening.ts`](../../packages/agent-acp/src/session/opening.ts#L372)).
  It logs nothing when the endpoint cannot open ([`code://packages/agent-acp/src/session/opening.ts`](../../packages/agent-acp/src/session/opening.ts#L380)).
- No client sees any of these reasons.
- ahpd's own `_meta` keys are spelt with `ahpd.`, as `ahpd.pullRequests` is ([`code://packages/sdk/src/host/facts.ts`](../../packages/sdk/src/host/facts.ts#L34)).
- Since #516, an update that arrives outside a turn opens a turn of the agent's own and is drawn there ([`code://packages/agent-acp/src/session/handlers.ts`](../../packages/agent-acp/src/session/handlers.ts#L286-L291)).
  beorn's fork kept those updates as strays, which is what his count counted.
- Two kinds of update are still dropped and counted nowhere.
  One is for another ACP session id ([`code://packages/agent-acp/src/session/handlers.ts`](../../packages/agent-acp/src/session/handlers.ts#L232-L233)).
  The other comes from a server the session let go of, since #549 ([`code://packages/agent-acp/src/session/opening.ts`](../../packages/agent-acp/src/session/opening.ts#L683-L691)).

## Who writes

- beorn's fork carries the four commits, in `agent-acp/src/session.ts`, `session/context.ts` and `session/opening.ts`.
- PR #563, beorn's, changes `agent-acp/src/session/turn.ts` for image attachments; it does not touch these files.
- The local branch `acp/20261128-2009-an-acp-agent-shows-its-own-work` is PR #516, merged.
- No other open PR or worktree changes `packages/agent-acp/src`.

## The change

- agent-acp keeps the `_meta` of the answer that opened the conversation, and puts it on the session state's `_meta` unchanged.
  A key the host sets wins over the same key from the server, as today.
- The session's `_meta` carries `ahpd.hostTools`: `{ available: true }`, or `{ available: false, reason }`.
  The reason is the one `serversFor` decided on.
  A session of a host with no tools to offer carries no key.
- `serversFor` logs every reason it leaves the host's tools out, once for each session whose client declared tools.
- The session's `_meta` carries the count of updates that agent-acp dropped, as `ahpd.droppedUpdates`.

## Questions for the plan

- The plan must ask Softov for the key names: `ahpd.hostTools` and `ahpd.droppedUpdates`, or beorn's `ahpd/hostTools` and `ahpd/unshownUpdateCount`.
- The plan must ask Softov whether the count of dropped updates is still wanted, now that own turns draw those updates.
