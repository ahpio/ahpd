---
title: A plugin makes its own delegation while the person is present
domain: plugin
status: built
priority: high
created: 2026-12-27
revalidated: 2026-12-27
requires:
  - plans/plugin/20261224-0219-a-plugin-relays-the-person-it-acts-for/plan.md
refs:
  - "[code://packages/sdk/src/access/relay.ts](../../../../packages/sdk/src/access/relay.ts) - per-call proofs (60 s, multi-use, user: only) and the subject-bound delegation lookup"
  - "[code://packages/sdk/src/access/delegations.ts](../../../../packages/sdk/src/access/delegations.ts) - x-ahpd/delegations/* refuse every plugin connection (NO_PLUGINS)"
  - "[code://packages/sdk/src/plugins/plugins.ts](../../../../packages/sdk/src/plugins/plugins.ts) - PluginHost.secret asks resolveRelay for user: and team: secrets on a host with people"
  - "[code://packages/sdk/src/host/sessionmethods.ts](../../../../packages/sdk/src/host/sessionmethods.ts) - createSession with ahpd.actsFor resolves a proof or a delegation for the participant subject"
  - "[code://packages/sdk/src/host.ts](../../../../packages/sdk/src/host.ts) - a served x- method is handed a proof minted for the caller"
  - "[code://packages/bot/src/plugin.ts](../../../../packages/bot/src/plugin.ts) - the private session is created with ahpd.actsFor and the bot as participant, and no proof"
  - "[code://packages/bot/src/commands.ts](../../../../packages/bot/src/commands.ts) - x-ahpd/bots/put and remove, which ahpw calls when they are served"
  - "[code://packages/bot/src/provider.ts](../../../../packages/bot/src/provider.ts) - the bot:// resource write, ahpw's fallback"
  - "[code://packages/computer/src/provider.ts](../../../../packages/computer/src/provider.ts) - create, setState, destroy, and the x-ahpd/computers/* methods"
  - "[code://packages/computer/src/plugin.ts](../../../../packages/computer/src/plugin.ts) - namedOnce, the session-start machines and the relay read a machine's secrets with only owner and team"
  - "[code://packages/computer/src/tools.ts](../../../../packages/computer/src/tools.ts) - the create and state tools, which get ToolCall.proof"
  - "[code://packages/server/src/commands/run.ts](../../../../packages/server/src/commands/run.ts) - wires resolveRelay into the plugin host"
---

## Goal

Since the relay check of the plan this one requires, two plugins break on a host with people.
A bot cannot open its private session, because it holds no proof and no delegation.
`@ahpd/computer` cannot read a machine's `user:` and `team:` secrets, because it passes only the owner.
This plan lets a plugin make a standing delegation for itself, only while the person it acts for is present with a live proof, and has the bot and computer plugins use it.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `rg "host.secret|SecretWork" packages/computer/src` - five read sites, each with only `owner` and `team`.
- `rg "ACTS_FOR_META" packages/bot/src` - the private session is made with `ahpd.actsFor` and no proof.
- `rg "NO_PLUGINS" packages/sdk/src/access` - a plugin connection may not list, add or remove delegations.
- `rg "mintRelayProof" packages/sdk/src` - proofs are minted for served `x-` methods, host tools and list operations, and not for resource writes or machine creation.

### Runtime path

```
person saves a bot / makes or starts a machine -> host mints proof for (plugin, owner) -> plugin calls host.delegate({ owner, proof, subject, grants }) -> users.delegations.json
later: bot wake / machine secret read -> resolveRelay by (owner, plugin, subject) -> delegation found -> allowed
```

### Gaps

- No host call lets a plugin add or remove a delegation.
- A `bot://` resource write and a machine made for a session carry no proof.
- Computer's secret reads name no subject, so no delegation could ever match them.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A bot gets a standing delegation when it is created, for its owner, subject `bot:<slug>` | Softov, 2026-12-27, chose "make one when the bot is created" over a CLI or a note | 02 |
| The bot's delegation grants only `session:create` | Softov, 2026-12-27, chose "session:create only" over asking per grant | 02 |
| Deleting a bot deletes its delegation | Softov, 2026-12-27, chose "removed with the bot" over keeping it | 02 |
| A machine whose secrets are read gets a delegation for plugin `computer` with only `vault:read`, owned by the machine's owner, removed with the machine | Softov, 2026-12-27, chose "delegation made with the machine" over a host proof on every port call or a note | 03 |
| The host call that makes one needs a live per-call proof for that owner, makes it for the calling plugin only, and takes grants only from a fixed list | Softov, 2026-12-27, chose "only with a live proof" over any owner with fixed grants | 01 |
| Bots and machines made before 0.19 get theirs at the owner's next action that carries a proof | Softov, 2026-12-27, chose "made at the owner's next action" over the daemon making them at start or owners adding them by hand | 02, 03 |
| For a bot, that action is saving it (`x-ahpd/bots/put` or the `bot://` write) or a bot tool call in the owner's talk, and a failed wake's log line says to save the bot once | Softov, 2026-12-27, chose "saving the bot, or a bot tool call" over a proof on every message | 02 |
| The fixed list is `session:create` and `vault:read` | (defaulted: the two grants the answers above name) | 01 |
| A subject must start with the calling plugin's own name and a colon | (defaulted: a plugin speaks only for its own actors, as the relay check already binds) | 01 |
| A plugin may remove only its own delegations, by subject | (defaulted: removing only shrinks access) | 01 |
| The call makes nothing on a host without people, where no relay check runs | (defaulted: nothing would read it) | 01 |
| A resource write carries a proof only to the plugin that serves the host's machines, `computer://`, and a machine made for a session carries one | Softov, 2026-12-27, chose "only computer://" over plugins opting in per scheme or every scheme | 01 |
| Machines made with no person present, and bots owned by a team or a project, are left for later and said in the 0.19 notes | Softov, 2026-12-27, chose "deferred and Upgrading lines" over problem files | - |

## Proposed architecture

- **Data flow** - `PluginHost.delegate({ owner, proof, subject, grants })` verifies the proof for `(plugin, owner)`, checks the subject prefix and the grants, and adds the delegation through the users directory, or returns the one already there. `PluginHost.undelegate(subject)` removes the plugin's delegations with that subject.
- **Event flow** - No new events. `users_changed` already fires on a change of `users.delegations.json`.
- **State flow** - Delegations stay in `users.delegations.json`. The bot and computer plugins keep no copy; they ask the host each time.
- **Layer responsibilities** - sdk: the host call, its checks, and proofs on resource writes and machine creation · server: wiring the users directory into the plugin host · bot: delegate on save and on a bot tool call, undelegate on delete · computer: delegate on create and start, name the subject `computer:<id>` on every read, undelegate on destroy.
- **Source-of-truth files** - [`code://packages/sdk/src/access/relay.ts`](../../../../packages/sdk/src/access/relay.ts), [`code://packages/sdk/src/plugins/plugins.ts`](../../../../packages/sdk/src/plugins/plugins.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - The host call](task-01-the-host-call.md) | done | - |
| [02 - Bots delegate on save](task-02-bots-delegate-on-save.md) | done | 01 |
| [03 - Machines delegate on create and start](task-03-machines-delegate-on-create-and-start.md) | done | 01 |

## Risks and tradeoffs

- A delegation for `computer` with `vault:read` lets the plugin read any of the owner's `user:` secrets while the machine exists, not only the ones the machine names - Softov accepted this on 2026-12-27; the host does not narrow by name.
- A bot made before 0.19 cannot wake on its own until its owner saves it once - the failed wake writes a problem line that says so.
- A proof lives 60 seconds - the plugin delegates inside the call that carried it, never later.

## Resume state

- **Done so far:** all three tasks, on 2026-12-27. [implemented.md](implemented.md) holds the checks and the departures.
- **Next action:** PR review and merge, with `check` and `check-windows` green.
- **Open questions:** none.
- **Watch out for:** `x-ahpd/delegations/*` must still refuse plugin connections; the new call is the only way in, and only with a proof.

## Final verification checklist

- [x] A plugin without a valid proof for the owner cannot make a delegation, for any grant or subject.
- [x] A plugin cannot make a delegation for another plugin, or for a subject outside its own name.
- [x] A grant outside `session:create` and `vault:read` is refused.
- [x] On a host with people, a bot saved by its owner wakes into its private session, and deleting it removes the delegation.
- [x] On a host with people, a machine needing a `user:` secret starts, runs commands, and still reads the secret after a daemon restart, and destroying it removes the delegation.
- [ ] The sdk, server, bot and computer suites pass, with `check` and `check-windows` green.
