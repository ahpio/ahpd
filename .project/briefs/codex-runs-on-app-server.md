---
title: Codex runs on app-server in a package of its own
created: 2026-12-26
refs:
  - git://05d2d6beb - the commit of ahpd the facts were checked at
  - "[code://packages/sdk/src/machines/agents.ts#L111-L117](../../packages/sdk/src/machines/agents.ts#L111-L117) - the `codex` row of `knownAgents`, whose command is `codex-acp`"
  - "[code://packages/agent-acp/src/presets.ts#L179-L197](../../packages/agent-acp/src/presets.ts#L179-L197) - the `codex` ACP preset: the adapter's four modes, the `api-key` sign-in and the `CODEX_HOME` machine"
  - "[code://packages/agent-acp/src/codex.ts#L1-L126](../../packages/agent-acp/src/codex.ts#L1-L126) - the Codex code in agent-acp: `auth/status` and `quota/status` read into an account and its windows"
  - "[code://packages/sdk/src/types/agents.ts#L135-L191](../../packages/sdk/src/types/agents.ts#L135-L191) - `Engine`, which each agent package registers"
  - "[code://packages/sdk/src/types/agent.ts#L1058-L1574](../../packages/sdk/src/types/agent.ts#L1058-L1574) - `Agent`, the contract the package fills"
  - "[code://packages/sdk/src/types/session.ts#L445-L1044](../../packages/sdk/src/types/session.ts#L445-L1044) - `Session`, the contract each chat fills"
  - "[code://packages/agent-claude/src/plugin.ts#L289-L295](../../packages/agent-claude/src/plugin.ts#L289-L295) - agent-claude's `apply`: a login adapter and an engine, the shape to copy"
  - "[code://packages/agent-pi/src/plugin.ts#L236-L247](../../packages/agent-pi/src/plugin.ts#L236-L247) - agent-pi's `apply`: one engine, a program spawned in RPC mode"
  - "[code://packages/agent-acp/src/session/opening.ts#L402-L444](../../packages/agent-acp/src/session/opening.ts#L402-L444) - the host tools offered as the `host` HTTP MCP server with a bearer token"
  - "[code://.project/decisions/agent-package-only-when-it-brings-a-runtime.md](../decisions/agent-package-only-when-it-brings-a-runtime.md) - the rule a new agent package passes"
  - file:///github/ahp-review/briefs/agent-sdks/codex.md - the research on `codex app-server`, `@openai/codex-sdk` and codex-acp at Codex 0.174.0, 2026-12-05
  - file:///github/ahp-review/server/openbot/harnesses.md - OpenBot's Codex client, read at `53af712`
  - file:///github/ahp-review/server/t3code/harnesses.md - T3 Code's Codex adapter, read at `05d96708`
  - file:///github/ahp-review/server/orca/harnesses.md - Orca's Codex chat mode, read at `137019ab`
---

# Codex runs on app-server in a package of its own

Softov wants a `@ahpd/agent-codex` package that drives `codex app-server` directly, beside agent-claude, agent-pi, agent-cofold and agent-acp.
The goal is more control over Codex than the `codex-acp` adapter gives.
The new package is Codex's main path and takes the `codex` id (Softov, 2026-12-26).
The ACP preset stays only as a fallback, renamed `codex-acp`, for a Codex version the package's pin does not cover yet.

## What others do

Every host reviewed on 2026-12-26 runs Codex on app-server, and none of them on ACP.

| Host | Spawn | Host tools | Permissions |
| --- | --- | --- | --- |
| OpenBot `53af712` | `codex app-server [-c k=v] --listen stdio://` (`src/backend/app-server-client.ts:340-348`) | `dynamicTools` on `thread/start`, called back on `item/tool/call`; the person's MCP servers in `config.mcp_servers` | `sandbox` `workspace-write` or `danger-full-access`; `approvalPolicy` `untrusted` or `on-request` |
| T3 Code `05d96708` | `codex app-server -c thread_unload_delay_secs=0`, one process for many threads (`apps/server/src/provider/codexLaunchArgs.ts:19-28`) | `mcp_servers.<t3>` as HTTP with a Bearer header in the thread config | Supervised `untrusted`+`readOnly`, Auto-accept edits `on-request`+`workspaceWrite`, Auto adds reviewer `auto_review`, Full `dangerFullAccess` |
| Orca `137019ab` | `codex [prefix] -c <hooks off> app-server`, a shared server pool (`src/main/codex/structured/launch/codex-structured-launch-args.ts:115-130`) | MCP in the thread config, less the servers Codex already has | Full `never`+`danger-full-access`, Auto `on-request`+`workspace-write`+`auto_review`, Ask `on-request`+`read-only`; a person's `-c` permission keys are stripped |
| VS Code `b90720003` | `codex app-server`, `initialize` with `experimentalApi: true`, bindings from `generate-ts --experimental` pinned to one Codex version | `dynamicTools`, restarting the thread when tools change before the first turn | the harness's own policy |

What they share:

- **Sign-in.** T3 Code starts a short-lived app-server for `account/login/start`, with ChatGPT in a browser, a device code or an API key (`CodexCliAuth.ts`). The CLI keeps owning `auth.json`. OpenBot runs `codex login --device-auth` and `codex login --with-api-key`.
- **One account, one home.** Each extra account gets its own `CODEX_HOME` in all three.
- **Catalogue.** `model/list` for models and effort; `account/rateLimits/read` for plan windows.
- **Sessions.** `thread/start`, `thread/resume`, `thread/fork`, `turn/start`, `turn/steer`, `turn/interrupt`, and compaction with `thread/compact/start`.
- **Approvals.** `item/commandExecution/requestApproval`, `item/fileChange/requestApproval` and `item/permissions/requestApproval`.

The protocol facts, the method list and what changed between versions are in the ahp-review brief `briefs/agent-sdks/codex.md`.
`thread/rollback` is gone; `thread/revert` replaces the history and does not restore files.

How the references get the `codex` program:

- **T3 Code** downloads a pinned release archive, 0.166.0, from `github.com/openai/codex/releases/download`, with a sha256 per platform target (`apps/server/src/provider/CodexInstallation.ts:40-95`).
- **OpenBot** keeps `native-runtime.lock.json` with Codex's GitHub release assets per target, checks each archive's sha256 digest (`src/main/provider-runtime-releases.ts:85-96`), and prefers its own copy over `PATH`.
- **VS Code** pins one version in `build/codex/codex-version.txt` and checks its bindings against it in CI.

## What ahpd has today

- Codex is the `codex` row of `knownAgents`, with the command `codex-acp` from `npm i -g @agentclientprotocol/codex-acp`.
- The ACP preset names the adapter's four modes, signs in with `api-key` from `CODEX_API_KEY` or `OPENAI_API_KEY`, and has a machine part with `CODEX_HOME=/ahpd/codex`.
- agent-acp has Codex-only code in `codex.ts`: it reads the adapter's `auth/status` and `quota/status` notifications into an account and quota windows.
- codex-acp 2.13.0 starts app-server itself and translates ACP to it, so ahpd talks to app-server today through a second process.
- Each agent package registers an `Engine` whose `open` returns an `Agent`; agent-claude also registers a login adapter.
- agent-acp offers the host tools as an HTTP MCP server named `host` with a per-session bearer token.
- agent-pi spawns a program in an RPC mode and maps its events, the closest shape to an app-server client.
- An agent can answer `installer()` with the vendor's install line, which the agents channel runs as the `install` operation for `config:change`. Its `run()` serves a host with no terminal. No agent downloads a pinned release today.

## Who writes

- `packages/agent-acp/src/presets.ts`: the `codex` preset key becomes `codex-acp`. `packages/agent-acp/src/codex.ts` stays for that preset.
- `packages/sdk/src/machines/agents.ts`: the `codex` row names `codex`, and a new `codex-acp` row names `codex-acp`. The daemon's setup reads this list. Open plans in `claude/` and `container/` read `knownAgents`; neither changes the `codex` row.
- Records that name `codex` as their id or `base` today run on codex-acp. After the rename they run on app-server unless they move to `codex-acp`.
- The `container/05` plans seed machine parts from `knownAgents`. A Codex machine part for the new package copies the ACP preset's part.

## The change

- A new package `packages/agent-codex` registers one engine, `codex`, with an `Agent` that spawns `codex app-server` over stdio.
- The package speaks app-server's JSON-RPC from bindings generated with `codex app-server generate-ts --experimental`, checked in, and tested against one pinned Codex version.
- A turn is `thread/start` or `thread/resume`, then `turn/start`; `item/*` notifications become `chat/*` actions.
- Approvals and `item/tool/requestUserInput` become the host's asks; `turn/interrupt` aborts; `turn/steer` is `sendSteeringMessage`.
- The host tools go in as `dynamicTools` answered on `item/tool/call`, and the session's MCP servers go in the thread config.
- `list`, `find` and `transcript` read `thread/list` and `thread/read`; `forkAt` is `thread/fork`; `rewindAt` is `thread/revert` where the thread allows it.
- Models come from `model/list`, plan windows from `account/rateLimits/read`, and sign-in from `account/login/start` or the login already in `CODEX_HOME`.
- The machine part is the ACP preset's part.
- The program is downloaded on demand (Softov, 2026-12-26). The package fetches the pinned Codex release for the host's platform from GitHub releases. It checks the archive against a sha256 kept in the package, and keeps it in the host's state folder. A `codex` the record names, or one on `PATH`, can be used instead.
- The ACP preset is renamed `codex-acp` and keeps `codex.ts`, so a record can still run Codex through the adapter as a fallback.
- Several Codex logins work as [codex-takes-several-logins](codex-takes-several-logins.md) says.

## Open points

- Does the download run on the first session, or only from the `install` operation a person with `config:change` starts?
- Where do the pinned version and the sha256 list live, and what updates them: a lock file in the package, as OpenBot does?

- Do records that name `codex` today move to `codex-acp` on their own, or run on app-server after the rename?
- One app-server per login home with many threads, as T3 Code and Orca do, or one per session, as the machine path does today?
- How do ahpd's approval modes map to app-server policy: the T3 Code table, the Orca table, or Codex's own policy left in the harness?
- Which Codex version is the first pin? The ahp-review brief read 0.174.0 on 2026-12-05; Codex releases every few days.
