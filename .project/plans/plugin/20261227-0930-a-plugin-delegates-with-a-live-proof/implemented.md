---
title: A plugin makes its own delegation while the person is present - implemented
date: 2026-12-27
refs:
  - "[code://packages/sdk/src/plugins/plugins.ts](../../../../packages/sdk/src/plugins/plugins.ts) - `delegateFor` and `undelegateFor`, the fold's `resourceProviderBy` and `computersBy`"
  - "[code://packages/sdk/src/host/resourcemethods.ts](../../../../packages/sdk/src/host/resourcemethods.ts) - the proof on a write to a plugin's scheme"
  - "[code://packages/sdk/src/host/machines.ts](../../../../packages/sdk/src/host/machines.ts) - the proof on a machine made for a session a person is creating"
  - "[code://packages/bot/src/plugin.ts](../../../../packages/bot/src/plugin.ts) - a bot's `session:create` delegation"
  - "[code://packages/computer/src/plugin.ts](../../../../packages/computer/src/plugin.ts) - a machine's `vault:read` delegation and the subject on every read"
---

A plugin can now leave a standing delegation behind for itself.
It can do so only while the person it will act for is present, shown by the proof the host minted for them.
`PluginHost.delegate` keeps the subject inside the plugin's own name and the grants to `session:create` and `vault:read`.
It answers the delegation already there rather than making a second.
`undelegate(subject)` removes the plugin's own delegations for a subject.
A bot gets its delegation when its owner saves it or uses a bot tool in their own talk, and loses it with the bot.
A machine gets one when its owner makes or starts it, and loses it however the machine goes.
`x-ahpd/delegations/*` still refuse every plugin connection.

## What was built

- [`code://packages/sdk/src/types/plugin.ts`](../../../../packages/sdk/src/types/plugin.ts), [`code://packages/sdk/src/types/users.ts`](../../../../packages/sdk/src/types/users.ts) - optional `delegate` and `undelegate` on `PluginHost`, `DelegateAsk` and `DelegableGrant`.
- [`code://packages/sdk/src/plugins/plugins.ts`](../../../../packages/sdk/src/plugins/plugins.ts) - the checks, each refused with a sentence. Nothing happens without people. The owner is `user:<id>`, the subject `<plugin>:<id>`, and the grants a non-empty list from the fixed two. `resolveRelay` must answer the proof in `proof` mode for exactly this plugin and owner. The users directory then adds the delegation, or the one there is answered. The fold records which plugin serves each scheme and which set `computers`.
- [`code://packages/sdk/src/host/resourcemethods.ts`](../../../../packages/sdk/src/host/resourcemethods.ts) - `resourceWrite` hands `write` a sixth argument, a proof for the writer, only when the scheme's plugin serves this host's machines (Softov, 2026-12-27). Every other plugin's scheme gets none, which a test checks.
- [`code://packages/sdk/src/host/machines.ts`](../../../../packages/sdk/src/host/machines.ts), [`code://packages/sdk/src/types/computers.ts`](../../../../packages/sdk/src/types/computers.ts) - `MachineSource.proof`. It is minted only for a person's own `createSession`, and only for a machine that is theirs.
- [`code://packages/server/src/plugins.ts`](../../../../packages/server/src/plugins.ts) - the loader hands each plugin host the base's users directory as its `delegations`.
- [`code://packages/bot/src/plugin.ts`](../../../../packages/bot/src/plugin.ts) and its `commands.ts`, `provider.ts`, `bottools.ts` and `private.ts` - a save by the owner delegates after the record is kept. A bot tool call in the owner's talk delegates too. A delete undelegates. A private session refused for want of one says the owner should save the bot once.
- [`code://packages/computer/src/plugin.ts`](../../../../packages/computer/src/plugin.ts) and its `provider.ts`, `tools.ts` and `secrets.ts` - a make reads its secrets with the proof, then delegates. A start, restart or resume by the owner delegates. `namedOnce` names `computer:<id>`. Every removal path undelegates.
- Docs: [PLUGINS.md](../../../../docs/plugins/PLUGINS.md#acting-for-a-person-later), [BOTS.md](../../../../docs/plugins/BOTS.md#a-bot-s-private-session), [COMPUTERS.md](../../../../docs/plugins/COMPUTERS.md#profiles).

## Verified

- [`packages/sdk/test/plugin-delegate.test.ts`](../../../../packages/sdk/test/plugin-delegate.test.ts), 10 cases - every refusal of `delegate`, the idempotent add and the no-op without people. Also `undelegate` reaching only its own plugin, a plugin still refused on `x-ahpd/delegations/add`, and the two new proofs.
- [`packages/bot/test/bot-delegation.test.ts`](../../../../packages/bot/test/bot-delegation.test.ts), 5 cases - save, second save, private session, delete, an admin's save, the wake's line, and bot tool calls.
- [`packages/computer/test/computer-delegation.test.ts`](../../../../packages/computer/test/computer-delegation.test.ts), 4 cases - make, start, a read after a restart, a read with none, removal, a host-only machine, and session machines.
- Suites, one at a time: sdk 6414 passed, server 2294, bot 395, computer 735 with 34 skipped.
- `tsc --noEmit`, `pnpm build`, `node tools/schema.mjs` and `pnpm boundary` pass.

## Departures from the plan

- No separate verify hook: `delegate` asks the `resolveRelay` the plugin host already holds, with no subject, and needs `proof` mode. `run.ts` needed no change.
- `host/spawn.ts` is unchanged: its wrapper is a backend's view of the store. The proof is minted in `resourcemethods.ts` instead.
- A `bot://` resource write is refused in favour of `x-ahpd/bots/put`, so the proof reaches a bot's save through the method.
- `delegate` and `undelegate` are optional on `PluginHost`, as `toolsFor` is.
- A delegation that cannot be made is a problem line or a warning, and the save or make stands.
- A machine is delegated only when it reads a `user:` or `team:` secret. A start includes a restart and a resume.

## Left for later

- A machine made for a session nobody is present for carries no proof, so it reads no `user:` or `team:` secret, as before.
- A bot owned by a team or a project gets no delegation, since a proof is only ever for a person.
