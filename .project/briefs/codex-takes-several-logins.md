---
title: Codex takes several logins
created: 2026-12-26
refs:
  - git://05d2d6beb - the commit of ahpd the facts were checked at
  - "[code://packages/agent-acp/src/logins.ts#L1-L14](../../packages/agent-acp/src/logins.ts#L1-L14) - `acp-login` connectors: a vault key, or for the host a profile such as `CODEX_HOME`, tried in the record's order"
  - "[code://packages/agent-acp/src/logins.ts#L243-L252](../../packages/agent-acp/src/logins.ts#L243-L252) - only the host's connectors may set a profile variable"
  - "[code://packages/agent-acp/src/session/logins.ts#L169-L176](../../packages/agent-acp/src/session/logins.ts#L169-L176) - the spawn environment: the record's, then the login's, then the start's"
  - "[code://packages/agent-acp/src/adapter.ts#L118-L183](../../packages/agent-acp/src/adapter.ts#L118-L183) - the `acp-login` adapter, which has a check and no sign-in"
  - "[code://packages/agent-claude/src/logins.ts#L1-L13](../../packages/agent-claude/src/logins.ts#L1-L13) - `claude-login` connectors: a token each, failover on 429, 5xx or no connection, none on a refused credential"
  - "[code://packages/agent-claude/src/adapter.ts#L214-L240](../../packages/agent-claude/src/adapter.ts#L214-L240) - the sign-in a `claude-login` connector runs on the host"
  - "[code://packages/sdk/src/connectors/channel.ts#L48-L62](../../packages/sdk/src/connectors/channel.ts#L48-L62) - `x-ahpd/connectors/signin` and `signin-finish`, which run a connector's sign-in"
  - "[code://packages/sdk/src/agents/channel.ts#L88-L102](../../packages/sdk/src/agents/channel.ts#L88-L102) - `x-ahpd/agents/login`, which signs in the daemon's own user with the record's environment and never a connector's"
  - "[code://packages/agent-acp/src/codex.ts#L1-L126](../../packages/agent-acp/src/codex.ts#L1-L126) - codex-acp's `auth/status` and `quota/status`, read per connection"
  - "[code://.project/briefs/codex-runs-on-app-server.md](codex-runs-on-app-server.md) - the package this brief adds logins to"
  - https://github.com/openai/codex/blob/2c3aa99b2/codex-rs/app-server/README.md - app-server at main `2c3aa99b2`, 2026-12-26: local history by account, and saved accounts and workspace switching
  - https://github.com/openai/codex/blob/2c3aa99b2/codex-rs/app-server-protocol/schema/typescript/v2/LoginAccountParams.ts - the `account/login/start` variants
  - file:///github/externals/openbot/src/backend/provider-drivers.ts - OpenBot's Codex accounts at lines 962-1020, read at `53af712`
  - file:///github/externals/openbot/src/backend/agent/provider-account-pool.ts - OpenBot's pool, which picks an account by its plan windows, lines 10-13 and 54-102
  - file:///github/externals/orca/src/main/codex/app-server/shared-servers/codex-shared-server-key.ts - Orca's server key per home and login identity, lines 151-208, read at `137019ab`
  - file:///github/externals/orca/src/main/codex/configuration/homes/codex-home-paths.ts - the folders Orca links from `~/.codex` into each account home, lines 51-113
  - file:///github/externals/t3code/apps/server/src/provider/Drivers/CodexHomeLayout.ts - T3 Code's shadow home: shared folders linked, `auth.json` private, lines 22-112 and 383-405, read at `05d96708`
  - file:///github/externals/t3code/apps/server/src/provider/CodexCliAuth.ts - T3 Code's sign-in through a short-lived app-server, lines 30-200
---

# Codex takes several logins

Softov wants Codex to run on several logins, as Claude and the ACP agents do.
A login is one ChatGPT account or one API key.
A record names its logins in order, a session uses the first ready one, and a used-up plan moves the session to the next.
A person signs each login in from a client.

## What others do

Every reference gives each account a Codex home of its own and runs one app-server per home.

- **OpenBot** declares `CODEX_HOME` as the account variable. Each account home is `<userData>/provider-accounts/<id>`, mode 0700; the default account is the person's own `~/.codex`. Sign-in runs `codex login`, `codex login --device-auth` or `codex login --with-api-key` in that home, or `account/login/start` on an app-server started there. An agent on a non-default account gets its own app-server. A pool picks an account from its plan windows. It keeps a 15% margin on windows of 24 hours or less, and 5% on longer ones. It moves an agent to another account when a plan runs out.
- **Orca** keeps each home at `<userData>/codex-accounts/<id>/home`. It links `skills`, `hooks`, `plugins`, `AGENTS.md` and more from `~/.codex`, and mirrors `config.toml`. Its server pool keys a server by home and by the login in that home's `auth.json`. The code says why: "Codex keeps its login in memory, so a home signed in to another account needs a new server". It reads `account/rateLimits/read` for accounts not in use, and switches account on its own when a setting allows it.
- **T3 Code** gives each Codex instance its own home. A "shadow" home links the shared folders (sessions, the SQLite store, skills, plugins, worktrees) and keeps `auth.json` private. It sets `CODEX_SQLITE_HOME` to the shared home, so history stays in one place. Sign-in runs on a short-lived app-server in that home, with ChatGPT in a browser, a device code or an API key. The CLI keeps owning `auth.json`.

## What app-server allows

Read at openai/codex main `2c3aa99b2`, 2026-12-26.

- One app-server has one active account. `account/read` names no account, and a login replaces the one in memory.
- `account/login/start` takes `apiKey`, `chatgpt` (an `authUrl` and a `loginId`), `chatgptDeviceCode` (a `verificationUrl`, a `userCode` and a `loginId`), and `chatgptAuthTokens`. The last one is marked for OpenAI's internal use only. `account/login/completed` says whether a login worked.
- The experimental `accountSession/list`, `add` and `switch` keep at most two ChatGPT users. A third user is refused, and a switch stops the threads that are loaded. It cannot run two accounts at once.
- `thread/list` with `currentAccountOnly: true` shows only the current ChatGPT login's threads. Without it, and for API-key logins, every local thread is listed. Direct access by thread id always works.

So several logins at once need one app-server per Codex home.

## What ahpd has today

- An `acp-login` connector holds a vault key, or, for the host only, a profile such as `CODEX_HOME`. A record tries its logins in order. A 429, a 5xx or a lost connection moves to the next; a refused credential ends the turn.
- The login's environment goes into the spawn, and codex-acp starts its own app-server with it. So each Codex login on the ACP path already gets its own home and its own app-server.
- The `acp-login` adapter has no sign-in. A `CODEX_HOME` connector is signed in by hand, outside ahpd, with `CODEX_HOME=<home> codex login`.
- `x-ahpd/agents/login` signs in the daemon's own user, with the record's environment and never a connector's.
- A `claude-login` connector has a sign-in on the host, run through `x-ahpd/connectors/signin` and `signin-finish`, and the connector types also have a device flow.
- `codex.ts` reads the account and plan windows per connection, so each login's plan is known while it runs.

## Who writes

- The new `packages/agent-codex` from [codex-runs-on-app-server](codex-runs-on-app-server.md): its login adapter, its spawn and its server pool.
- `packages/agent-acp/src/adapter.ts`: the `codex-acp` fallback could get the same sign-in on its `acp-login` connectors.
- The host's state folder, where each login's home lives. The `container/05` plans give a machine its own `CODEX_HOME=/ahpd/codex`; a login in a machine needs its own home there too.

## The change

- `@ahpd/agent-codex` registers a `codex-login` adapter. One connector is one login: a Codex home in the host's state folder, mode 0700, or an API key in the vault.
- A connector's sign-in runs `account/login/start` on a short-lived app-server in that home. A device code shows its link and code in the client; a browser login shows its link; an API key is read from the vault.
- A connector's check runs `account/read` in its home, and its plan windows come from `account/rateLimits/read`, also for logins not in use.
- The package keeps one app-server per login home, shared by every session on that login.
- A record names its logins in order, as for Claude. A used-up plan, a 429 or a 5xx moves the next turn to the next ready login; a refused credential does not.
- Each login home links the shared folders from one base home, as T3 Code and Orca do, and keeps `auth.json` private. With the sessions folder and `CODEX_SQLITE_HOME` shared, a thread started on one login can resume on another.
- The daemon user's own `~/.codex` is a login too, so a host with one account needs no connector.

## Open points

- Which folders does a login home share: sessions and the SQLite store as T3 Code does, or also `config.toml` as Orca does?
- Does a failover move a running thread to the next login, resuming it there, or only start the next turn there?
- Can a person's connector hold a ChatGPT login, or only the host's, as `acp-login` allows only the host's profile variables today?
- Does the `codex-acp` fallback get the same sign-in, through `codex login` in the connector's home?
- How does a login work in a machine: one home per login under `/ahpd/codex`, or a key only?
