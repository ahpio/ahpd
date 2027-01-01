---
title: OpenCode signs in from a client
created: 2026-12-26
refs:
  - git://05d2d6beb - the commit of ahpd the facts were checked at
  - "[code://packages/agent-acp/src/presets.ts#L239-L251](../../packages/agent-acp/src/presets.ts#L239-L251) - the `opencode` preset: `acp`, auto-update off, models and stats, no sign-in"
  - "[code://packages/agent-acp/src/presets.ts#L363-L411](../../packages/agent-acp/src/presets.ts#L363-L411) - the `antigravity` preset, the one row with a `login`, a `verify`, `models` and `usage`"
  - "[code://packages/sdk/src/types/agent.ts#L1596-L1623](../../packages/sdk/src/types/agent.ts#L1596-L1623) - `AgentLoginShape` and `AgentLogin`: arguments, an optional link host list, an optional code"
  - "[code://packages/sdk/src/agents/links.ts#L18-L30](../../packages/sdk/src/agents/links.ts#L18-L30) - `linkAt`, which takes only an `https:` link at a host the row allows"
  - "[code://packages/sdk/src/machines/agents.ts#L152-L168](../../packages/sdk/src/machines/agents.ts#L152-L168) - the `opencode` row of `knownAgents`, with no key variable"
  - file:///github/externals/orca/src/shared/agent-session/lifecycle/launch/agent-session-setup-commands.ts - Orca's sign-in commands, `opencode auth login` at lines 35-39, read at `137019ab`
  - file:///github/externals/openbot/src/backend/opencode-usage.ts - OpenBot reads `auth.json` and `opencode.db` to know OpenCode is signed in, lines 36-37 and 195-232, read at `53af712`
  - file:///github/externals/t3code/packages/provider-opencode/src/server/usageLimits.ts - T3 Code reads `auth.json` or `OPENCODE_AUTH_CONTENT`, lines 106-137, read at `05d96708`
---

# OpenCode signs in from a client

The terminal `x-ahpd/agents/login` this brief builds on was removed by plan [one sign-in for agents and connectors](../plans/plugin/20270101-1311-one-sign-in-for-agents-and-connectors/plan.md).
A row with a `login` that has neither `link` nor `code` now names no sign-in, so the change below needs a flow of its own.
The facts below were checked before that.

Softov wants a person to sign OpenCode in from an ahpd client, as Antigravity already does.
Today an OpenCode record runs only with the sign-ins its program already has, made in a terminal by hand.
The goal is a `login` on the `opencode` row, so the client's sign-in action works for OpenCode where its program allows it.

## What others do

None of the three references drive OpenCode's sign-in through ACP.

- **Orca** opens a terminal that runs `opencode auth login`, or `opencode2 auth login` for 2.x, and does not read its output.
- **OpenBot** runs no sign-in. Its row's sign-in kind is `external`, and it reads `$XDG_DATA_HOME/opencode/auth.json` and the credential rows of `opencode.db` to say whether OpenCode is signed in. An optional OpenCode Go key goes in through `OPENCODE_CONFIG_CONTENT`, and the inherited `OPENCODE_API_KEY` is cleared.
- **T3 Code** drives OpenCode through `opencode serve`, and reads `auth.json` or `OPENCODE_AUTH_CONTENT` for the Go key.

For per-account isolation, Orca gives each account `XDG_DATA_HOME`, `XDG_STATE_HOME`, `OPENCODE_DB` and an empty `OPENCODE_AUTH_CONTENT`.

## What ahpd has today

- The `opencode` preset spawns `opencode acp` with `OPENCODE_DISABLE_AUTOUPDATE=1`, lists models with `opencode models` and reads `opencode stats`. It has no `authenticate` and no `login`.
- The `opencode` row of `knownAgents` names no key variable.
- `AgentLoginShape` has three kinds. With `link`, the host waits for an `https:` link at an allowed host. With `code`, the person then sends one line. With neither, the sign-in is a plain terminal sign-in.
- `x-ahpd/agents/login` runs the row's arguments in a host terminal the caller owns, with echo off. It answers at a link, at the program's exit, or after 30 seconds.
- Only the `antigravity` preset sets `login` today.
- The machine part moves OpenCode's XDG folders under `/ahpd/opencode`, so a machine has its own sign-in store.

## Who writes

- `packages/agent-acp/src/presets.ts`: the `opencode` and `kilo` rows. Kilo is an OpenCode fork and may take the same sign-in.
- No open plan in `.project/plans/` touches these rows.

## The change

- The `opencode` preset gets `login: { args: ['auth', 'login'] }`, a plain terminal sign-in, so the client's sign-in runs `opencode auth login` in a host terminal.
- Where `opencode auth login` prints an OAuth link for a provider, the row names that provider's hosts in `link`, so the client gets the link too.
- The preset gets a signed-out check, from `auth.json` or from a command that lists its credentials. A record then says when OpenCode has no sign-in.
- The `kilo` row gets the same, once Kilo's own command is read.

## Open points

- `opencode auth login` asks for a provider first, in an interactive list. Can a person drive that list through the login terminal with echo off, or does the row pass a provider as an argument? (unverified)
- Which providers print a link, and at which hosts? (unverified; OpenCode was not installed on the machine this brief was written on)
- Does `opencode acp` advertise `authMethods` on `initialize`? If it does, an `authenticate` row is a second path. (unverified)
- Is there a command that lists credentials and exits, such as `opencode auth list`, for the signed-out check? (unverified)
- Should an OpenCode Go key be a key variable of the row, as OpenBot does?
