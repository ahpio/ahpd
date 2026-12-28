---
title: Push notifications
status: current
covers:
  - packages/push/src/plugin.ts
  - packages/push/src/watch.ts
refs:
  - "[code://packages/push/src/plugin.ts#L15-L37](../../packages/push/src/plugin.ts#L15-L37) - the notifier, as VS Code's sessions window notifier"
  - "[code://packages/push/src/plugin.ts#L93-L94](../../packages/push/src/plugin.ts#L93-L94) - `titleOf`, the fallback title `Session <id>`"
  - "[code://packages/push/src/plugin.ts#L259-L271](../../packages/push/src/plugin.ts#L259-L271) - `audience`, the devices that hear a session"
  - "[code://packages/push/src/plugin.ts#L355-L365](../../packages/push/src/plugin.ts#L355-L365) - `track`, a held session at the status it starts from"
  - "[code://packages/push/src/plugin.ts#L371-L386](../../packages/push/src/plugin.ts#L371-L386) - `moved`, one status move"
  - "[code://packages/push/src/plugin.ts#L395-L414](../../packages/push/src/plugin.ts#L395-L414) - `take`, the root channel's events, and the drop of a change to a session not held"
  - "[code://packages/push/src/plugin.ts#L427-L453](../../packages/push/src/plugin.ts#L427-L453) - the connection: subscribe to the root, then `listSessions`"
  - "[code://packages/push/package.json#L79](../../packages/push/package.json#L79) - the manifest asks for `session:list`"
  - "[code://packages/push/README.md#L47](../../packages/push/README.md#L47) - what the README says the grant is for"
  - "[code://packages/sdk/src/host/gate.ts#L67](../../packages/sdk/src/host/gate.ts#L67) - `listSessions` needs `session:list`"
  - "[code://packages/sdk/src/host/gate.ts#L603-L613](../../packages/sdk/src/host/gate.ts#L603-L613) - `ownsSession`: a plugin owns only `plugin:<name>` and `root:` sessions"
  - "[code://packages/sdk/src/host/routing.ts#L251-L262](../../packages/sdk/src/host/routing.ts#L251-L262) - `sessionVisible`, which filters the root channel's session events by owner unless the connection holds `session:others`"
  - "[code://packages/sdk/src/host.ts#L697-L720](../../packages/sdk/src/host.ts#L697-L720) - `projectNotificationForClient`, where `sessionVisible` drops a root event for a connection"
  - https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/sessions/contrib/sessions/browser/sessionsWindowNotifier.ts#L76-L101 - the notifier push follows
  - https://github.com/microsoft/agent-host-protocol/blob/spec/v1.0.0/types/channels-root/notifications.ts#L107-L108 - a client with no cached entry may ignore a summary change
  - git://5d00af072 - the commit this spec was written at
---

`@ahpd/push` tells a person's devices when one of their sessions needs input, completed or failed.
It is a client of its own host, as VS Code's sessions window notifier is.
It subscribes to the root channel and holds the host's session list.
It reads the sessions that exist at start with `listSessions`, and the root channel's `sessionAdded`, `sessionSummaryChanged` and `sessionRemoved` keep the list current.
Device registration is in [resources-and-channels.md](resources-and-channels.md#a-device-registers-for-push).

## Scenarios

### The plugin connects

WHEN the daemon emits `listening`
THEN the plugin connects to its host, subscribes to the root channel, and then reads every page of `listSessions`
AND each listed session is held at the status it is listed at, and that status is never a move
AND a session the channel added during the read keeps what the channel said.

### A session moves

WHEN a held session moves into `needsInput` or into failure
THEN its devices are told at once.

WHEN a held session moves into completed
THEN its devices are told after `COMPLETED_DELAY_MS` (1.5 s), only if it is still completed then
AND any move in between drops the completed notice.

### A session that does nothing

WHEN a session never changes status
THEN no notice is sent for it, whether it is held or not.

### A change to a session not held

WHEN `root/sessionSummaryChanged` names a session the plugin does not hold
THEN `take` drops it, as the AHP spec lets a client with no cached entry do.

### The list cannot be read

WHEN `listSessions` is refused
THEN the plugin logs `push: the host's session list could not be read: <reason>` once
AND it still tells the sessions that the root channel adds from then on
AND a session that existed before is never held, so its moves are never told.

### A call waits for an answer

WHEN the host raises `approval` with `waiting` for a scheduled call or a plugin's call
THEN the owner's `person` devices get one notice, `Approval: <tool>`, with the item's id in `data.approval`
AND a retry stops once the item is answered or withdrawn.

WHEN the call names a connector
THEN the title is `Approval: <tool> · <connector>`, from the event's `connectorLabel`, else its `connector`
AND `connectorLabel` is the connector's account as its last check named it, else its title
AND the notice never carries the call's input.

WHEN the item is a session's
THEN push sends no notice for it, because the session's move into `needsInput` is its notice.

WHEN a scheduled call ends
THEN `scheduled_call` with `completed` or `failed` is told as before, and its `asking` state is told by the item alone.

### A person watches the host's approvals

WHEN a person sends `x-ahpd/push/settings` with `watch: true`
THEN the switch is kept per person in `<configDir>/push-watch.json`, if they hold `*:*`
AND a person without `*:*` is refused `-32009`, and a read or `watch: false` needs no grant.

WHEN the host raises `approval` with `waiting` for an item whose owner is `root:` or `plugin:`
THEN each watcher who holds `*:*` now gets the notice on their `person` devices
AND a device gets one notice per item, also when it is the owner's device too.

WHEN a device hears the item only as a watcher's
THEN its body is `Waiting for an answer (host).` or `Waiting for an answer (plugin <name>).`
AND a device that is also the owner's reads `Waiting for your answer.` once.

WHEN the item's owner is a person, or the item is a session's
THEN no watcher gets a notice for it.

WHEN the host has no users file
THEN every device already hears every item, so `settings` answers `{ watch: false, mayWatch: false }` and refuses a set.

### What `session:list` is for

WHEN the host has a users file
THEN `listSessions` needs `session:list`, and the manifest asks for it
AND the grant buys only the start list; every later status comes from the root channel.

## Known gaps

### A plugin sees only its own sessions on a host with people

On a host with a users file, `sessionVisible` filters the root channel's session events per connection.
A connection without `session:others` hears only the sessions it owns.
For a plugin, `ownsSession` counts only `plugin:<name>` and `root:` owners.
With only `session:list`, push therefore gets:

| What | For a person's session |
|---|---|
| `listSessions` | succeeds, without the person's sessions |
| `root/sessionAdded` | never reaches the plugin |
| `root/sessionSummaryChanged` | never reaches the plugin |

So, as the code reads, push on a host with people tells nobody about their own sessions, with or without the list.
This is read from the gate and routing code and is not confirmed by a run.
The push tests stub the host connection, so the host's filter never runs in them.
The fix needs `session:others` for the plugin, or a different way for a plugin to hear sessions; nobody has chosen one.

### The start list could go

The plugin could hold a session at its first `sessionSummaryChanged` instead of dropping it.
A summary change that carries a status is a real move.
The rule that a listed status is not a move does not apply to it.
That removes the need for `listSessions` and `session:list`.
The cost: a summary change carries only the keys that changed, usually `status` alone.
The first notice for such a session then says `Session <id>`, from `titleOf`, and names no workspace, until a title change arrives.
The real title needs a read of the session, which is another gated call.
