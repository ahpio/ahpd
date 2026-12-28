---
title: The Copilot, Cursor and Grok presets learn what the Antigravity one does
created: 2026-12-26
refs:
  - git://05d2d6beb - the commit of ahpd the facts were checked at
  - "[code://packages/agent-acp/src/presets.ts#L363-L411](../../packages/agent-acp/src/presets.ts#L363-L411) - the `antigravity` preset: modes, a key sign-in, a `login`, a `verify`, `models` and `usage`"
  - "[code://packages/agent-acp/src/antigravity.ts#L1-L214](../../packages/agent-acp/src/antigravity.ts#L1-L214) - Antigravity's vendor module: `_meta` capabilities, the system prompt, the plan, inline errors, tools left out, usage"
  - "[code://packages/agent-acp/src/codex.ts#L1-L126](../../packages/agent-acp/src/codex.ts#L1-L126) - Codex's vendor module: account and quota notifications"
  - "[code://packages/agent-acp/src/presets.ts#L220-L238](../../packages/agent-acp/src/presets.ts#L220-L238) - the `copilot` preset: `--acp`, auto-update off, GitHub's MCP server as its own, a machine"
  - "[code://packages/agent-acp/src/presets.ts#L314-L325](../../packages/agent-acp/src/presets.ts#L314-L325) - the `cursor` preset: `acp`, `cursor_login` with `CURSOR_API_KEY`, a machine"
  - "[code://packages/sdk/src/types/agent.ts#L1596-L1623](../../packages/sdk/src/types/agent.ts#L1596-L1623) - `AgentLoginShape`: arguments, an optional link host list, an optional code"
  - "[code://packages/sdk/src/agents/channel.ts#L88-L101](../../packages/sdk/src/agents/channel.ts#L88-L101) - the login and code methods a client calls"
  - "[code://packages/agent-acp/src/connection.ts#L179-L180](../../packages/agent-acp/src/connection.ts#L179-L180) - `_session/steering`, which agent-acp already sends where a server advertises it"
  - "[code://packages/sdk/src/machines/agents.ts#L138-L151](../../packages/sdk/src/machines/agents.ts#L138-L151) - the `copilot` row of `knownAgents`"
  - "[code://packages/sdk/src/machines/agents.ts#L259-L274](../../packages/sdk/src/machines/agents.ts#L259-L274) - the `cursor` row of `knownAgents`; there is no `grok` row"
  - file:///github/ahp-review/briefs/agent-sdks/grok.md - Grok is the `grok` CLI with ACP and a model API, and the CLI needs a preset, 2026-12-05
  - file:///github/ahp-review/briefs/agent-sdks/cursor.md - Cursor stays an ACP preset, 2026-12-05
  - file:///github/ahp-review/briefs/agent-sdks/copilot.md - a native Copilot package at medium priority beside the preset, 2026-12-05
  - file:///github/externals/openbot/src/backend/acp-flavor.ts - OpenBot's per-agent ACP flavors, Copilot at 377-414, Grok at 429-502, Cursor at 843-903, read at `53af712`
  - file:///github/externals/openbot/src/backend/agent/cli-code-login.ts - OpenBot's parser for a sign-in link and a device code, lines 190-266
  - file:///github/externals/orca/src/main/acp/acp-dialects - Orca's per-agent dialects, read at `137019ab`
  - file:///github/externals/orca/src/main/acp/launch/acp-launch-registry.ts - Orca's ACP launch specs, Grok at 64-100
---

# The Copilot, Cursor and Grok presets learn what the Antigravity one does

Softov wants the Copilot, Cursor and Grok agents to get the care the Antigravity preset got.
Antigravity signs in from a client and says when its account waits on a verification.
It lists its models and plan windows with no session.
A vendor module reads its `_meta` and its errors.
The goal is the same for these three, as far as each program allows, learned from OpenBot and Orca.

## What others do

"Grok Build" names two things.
In OpenBot and Orca, Grok is xAI's `grok` CLI with native ACP, `grok ... agent stdio`.
In T3 Code, Grok Build is the Cursor driver on `@cursor/sdk`, and Orca notes that Cursor's desktop app installs as `Grok Build.app` after a rebrand.
This brief means xAI's `grok` CLI by Grok, and `cursor-agent` by Cursor.

### Copilot

- **Sign-in.** OpenBot runs `copilot login`, or `copilot login --device-code` with stdin closed. It reads a JSON line `{"type":"verification_url","data":{verification_url,user_code}}`, or the first `https://` link and the code after "enter this one-time code". Orca runs `copilot login`, and `--device-code` on a remote host.
- **Signed in.** Both read `loggedInUsers` in `$COPILOT_HOME/config.json`.
- **Plan.** Orca reads `gh api /copilot_internal/user`, then Copilot's own cached copy of it.
- **Launch.** OpenBot adds `--no-auto-update`. Orca adds `--add-dir` per extra folder, and removes `COPILOT_ALLOW_ALL` and `COPILOT_ASSISTED_APPROVAL`, because the second one stops `--acp` at start. Orca's minimum is 1.0.88.
- **Permissions.** From CLI 1.0.119, the config option `allow_all` in the `permissions` category takes `off`, `auto` and `on` (Orca `copilot-dialect.ts:83`).
- **Modes.** Agent and plan are `https://agentclientprotocol.com/protocol/session-modes#agent` and `#plan`.
- **Vendor events.** A client subscribes in `_meta["github.com/copilot"].events`: OpenBot asks for `session.error` and `session.info`, T3 Code for subagent events, deltas and `session.compaction_complete`.
- **Other.** Steering works from 1.0.125. `ask_user` exists only for a client that advertises `elicitation.form`. Models are listed from a throwaway session in a temp folder. A used-up plan is read from the error.

### Cursor

- **Sign-in.** OpenBot sends ACP `authenticate` with `cursor_login`, and falls back to `cursor-agent login` with `NO_OPEN_BROWSER=1`, taking the first `https://` link. Orca sends no `authenticate` while signed out, because it opens a browser and waits; it runs `cursor-agent login` in a terminal.
- **Key accounts.** OpenBot sets `CURSOR_API_KEY`, an empty `CURSOR_AUTH_TOKEN` and `AGENT_CLI_CREDENTIAL_STORE=memory`, from version 2026.10.01.
- **Signed in.** Orca reads the OS keychain entry `cursor-access-token`, then `auth.json`, then `cli-config.json`.
- **Launch.** Orca runs `cursor-agent --disable-auto-update acp`.
- **Models.** Orca sends `_meta.parameterizedModelPicker: true` and gets the `fast` and `thinking` options; it lists models with the sessionless `cursor/list_available_models`.
- **Vendor requests.** `cursor/ask_question` and `cursor/create_plan`, which saves a plan and ends the turn; `cursor/update_todos` and `cursor/task` are reports.
- **Errors.** Read from message text: "Upgrade your plan", `RetriableError: [resource_exhausted]`, "Please sign in to continue" and `[unauthenticated]`.
- **MCP.** OpenBot removes its server names from `~/.cursor/projects/<slug>/mcp-disabled.json` and writes a `.workspace-trusted` marker.

### Grok

- **Launch.** OpenBot runs `grok --no-auto-update agent stdio` and sets the unset `GROK_FEEDBACK_ENABLED`, `GROK_WORKFLOWS`, `GROK_TURN_SUMMARY` and `GROK_CLAUDE_SKILLS_ENABLED` to `0`. Orca runs `grok agent stdio`. OpenBot's minimum is 1.0.5.
- **Sign-in.** `grok login`, or `grok login --device-auth` on a remote host. The store is `$GROK_HOME/auth.json`, default `~/.grok`.
- **ACP sign-in.** Both send `authenticate` with `xai.api_key` when `XAI_API_KEY` is set, else `cached_token`, and never an interactive method.
- **Plan.** Orca runs `grok usage --json`; OpenBot calls `_x.ai/account/usage` and `_x.ai/billing`.
- **Vendor methods.** `_x.ai/yolo_mode_changed` at session start, `_x.ai/interject` to steer, and `x.ai/ask_user_question`, `x.ai/exit_plan_mode` and `x.ai/mcp/elicit` as requests.

## What ahpd has today

- The `antigravity` preset is the one row with `login`, `verify` and `usage`, and `antigravity.ts` is its vendor module. `codex.ts` is the only other one.
- The `copilot` preset spawns `copilot --acp` with `COPILOT_AUTO_UPDATE=false`, leaves out GitHub's MCP server, and has a machine part. It has no sign-in, no models, no usage and no modes.
- The `cursor` preset spawns `cursor-agent acp` and sends `cursor_login` only when `CURSOR_API_KEY` is set. It has no `login`, no models and no usage.
- There is no `grok` row in `knownAgents` and no `grok` preset.
- `AgentLoginShape` reads a link and an optional pasted code. It has no field for a device code the person types on the sign-in page.
- agent-acp sends `_session/steering` where a server advertises it, and answers form elicitations.

## Who writes

- `packages/agent-acp/src/presets.ts`, a vendor module per agent beside `antigravity.ts`, and `packages/sdk/src/machines/agents.ts` for a new `grok` row.
- `packages/sdk/src/types/agent.ts` and `packages/sdk/src/agents/channel.ts` if the login gains a device code.
- The `container/05` plans read machine parts from the presets; a `grok` machine part is new there.
- No open plan in `.project/plans/` changes these rows.

## The change

- `AgentLoginShape` can name a device code that the program prints, and the login answer carries it, so a client shows the code beside the link.
- The `copilot` row gets `login` with `login --device-code` and the `github.com` host, and a signed-in check on `config.json`.
- The `copilot` row names its two modes, adds `--no-auto-update`, and removes `COPILOT_ALLOW_ALL` and `COPILOT_ASSISTED_APPROVAL` from its environment.
- A `copilot.ts` vendor module subscribes to `session.error` and `session.info`. It maps the `allow_all` option to the host's approval modes, and reads a used-up plan as a failover.
- The `cursor` row gets `login` with `login` and `NO_OPEN_BROWSER=1`, `--disable-auto-update`, and the key environment OpenBot uses.
- A `cursor.ts` vendor module sends `parameterizedModelPicker`, answers `cursor/ask_question` and `cursor/create_plan` as host questions, and reads Cursor's plan and sign-in errors.
- A `grok` row and preset are added, with the command `grok --no-auto-update agent stdio` and the install `npm i -g @xai-official/grok`.
- The `grok` preset takes `XAI_API_KEY` as its key, and sends `authenticate` with `xai.api_key` or `cached_token`.
- The `grok` preset has `login` with `login --device-auth`, `usage` from `grok usage --json`, and a `GROK_HOME` machine part.
- A `grok.ts` vendor module maps `_x.ai/interject` to steering, and `x.ai/ask_user_question` and `x.ai/exit_plan_mode` to host questions.

## Open points

- The link hosts and output of `copilot login --device-code`, `cursor-agent login` and `grok login --device-auth` were read in OpenBot's parser, not from a run. Each row needs a run before it names `link`, as the `antigravity` row did. (unverified)
- Does Copilot's usage come from `gh api /copilot_internal/user`, which needs `gh` signed in, or from Copilot's cached copy only?
- Should ahpd read Cursor's plan through `api2.cursor.sh` `DashboardService/GetCurrentPeriodUsage`, a private API, as OpenBot and T3 Code do?
- Should ahpd write into `~/.cursor/projects/<slug>/mcp-disabled.json`, as OpenBot does, or leave the person's Cursor files alone?
- Which Grok feature switches stay off by default for ahpd sessions?
