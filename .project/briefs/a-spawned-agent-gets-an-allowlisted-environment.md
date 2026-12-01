---
title: A spawned agent gets an allowlisted environment
created: 2026-12-01
refs:
  - git://da2af9b01 - the commit of ahpd the facts were checked at
  - git://9f04a0193e28 - the commit of VS Code the facts were checked at
  - git://bcdbf7af3 - beorn's fork spawns an ACP server with an allowlist and the record's env, and adds `childEnvPass`
  - git://891ec1d90 - beorn's fork skips a credential name that a pass-list prefix selects, with `looksLikeCredentialName`
  - "[code://packages/agent-acp/src/connection.ts#L214-L231](../../packages/agent-acp/src/connection.ts#L214-L231) - `connectAcp`, which spawns the server with `{ ...process.env, ...options.env }`"
  - "[code://packages/agent-acp/src/session/opening.ts#L664-L681](../../packages/agent-acp/src/session/opening.ts#L664-L681) - a session's server, on this host or through a machine's program, both through `connectAcp`"
  - "[code://packages/agent-acp/src/catalog.ts#L482-L491](../../packages/agent-acp/src/catalog.ts#L482-L491) - a catalog read spawns the server through `connectAcp`"
  - "[code://packages/agent-acp/src/plugin.ts#L117](../../packages/agent-acp/src/plugin.ts#L117) - a record's `env`, \"merged over the daemon's own\""
  - "[code://packages/sdk/src/host/spawn.ts#L1196](../../packages/sdk/src/host/spawn.ts#L1196) - the chat's helper variables, the only `env` the host gives a backend"
  - "[code://packages/sdk/src/machines/shellenv.ts#L1-L41](../../packages/sdk/src/machines/shellenv.ts#L1-L41) - `ShellEnv` and `shellEnvOf`: an operator's map over the daemon's environment, `null` removes a name"
  - "[code://packages/sdk/src/machines/terminals.ts#L421](../../packages/sdk/src/machines/terminals.ts#L421) - a host terminal gets `shellEnvOf(process.env, shellEnv)`"
  - "[code://docs/sdk/HOST.md#L120](../../docs/sdk/HOST.md#L120) - `shellEnv` reaches the host terminals and the Claude backend's Bash commands"
  - "[code://packages/agent-claude/src/options.ts#L455](../../packages/agent-claude/src/options.ts#L455) - the Claude CLI's environment, the daemon's with the record's `env` over it"
  - "[code://packages/agent-claude/src/session/servers.ts#L198](../../packages/agent-claude/src/session/servers.ts#L198) - the Claude CLI's environment is `ctx.cliEnv ?? process.env`"
  - "[code://packages/agent-pi/src/backend.ts#L325-L330](../../packages/agent-pi/src/backend.ts#L325-L330) - pi's shell tool lays the record's `env` over the command's own"
  - "[code://packages/sdk/src/sessions/nested.ts#L225](../../packages/sdk/src/sessions/nested.ts#L225) - the program that starts a host inside a machine"
  - "[code://packages/server/src/commands/join.ts#L229](../../packages/server/src/commands/join.ts#L229) - a joined session's host process on this machine"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/claude/claudeSdkOptions.ts#L386-L412 - `buildSubprocessEnv`: a sparse environment for Claude in proxy mode, the whole one in native mode
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostTerminalManager.ts#L323 - a VS Code agent host terminal starts from the whole environment
---

# A spawned agent gets an allowlisted environment

Softov wants an agent program that ahpd spawns to get only the environment it needs, not the daemon's whole environment.
A provider key or other credential that reaches the daemon, for example by an environment file, reaches every ACP server today.
An agent's tool call can print its environment, so the key is one command away from the model and the transcript.
The goal is that every agent program starts with a fixed allowlist plus its record's own `env`.
A deployment names anything more in one list, and that list cannot hold a credential.

## What others do

### beorn's fork

- `git://bcdbf7af3`: `connectAcp` spawns the server with `childEnvironment(process.env, options.env)`.
  - The allowlist has these names:

    | Group | Names |
    |---|---|
    | the person | `PATH`, `HOME`, `USER`, `LOGNAME`, `SHELL`, `USERPROFILE` |
    | temporary folders | `TMPDIR`, `TMP`, `TEMP` |
    | locale and terminal | `LANG`, `LANGUAGE`, the `LC_*` names, `TZ`, `TERM`, `COLORTERM`, `NO_COLOR`, `FORCE_COLOR` |
    | proxy and certificates | `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY`, `ALL_PROXY` in both cases, `NODE_USE_ENV_PROXY`, `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE`, `SSL_CERT_DIR` |
    | Windows | `SystemRoot`, `SYSTEMROOT`, `SystemDrive`, `COMSPEC`, `PATHEXT`, `APPDATA`, `LOCALAPPDATA`, `PROGRAMDATA` |

  - The record's own `env` goes over the allowlist. A name that neither sets is absent, not empty.
  - The names held back are logged once per command, names only, at `info`.
  - A deployment names more in `AHPD_CHILD_ENV_PASS`, read at the start into the host's `childEnvPass`. An entry is an exact name or a prefix that ends in `*`.
  - The host lays the selected names into the `env` it gives each backend, under the chat's helper variables.
  - An entry that is not a shell name, or that looks like a credential, stops the start. The credential case is `@gate/child-env-pass-credential`.
- `git://891ec1d90`: `looksLikeCredentialName` moves to the sdk. The spawn skips a name that a prefix selects when the name looks like a credential, so `A*` does not pass `ANTHROPIC_API_KEY`.
  - A name looks like a credential when its last word is `API_KEY`, `APIKEY`, `TOKEN`, `SECRET`, `PASSWORD`, `PASSWD`, `CREDENTIAL` or `CREDENTIALS`.
  - It also looks like one when it starts with a provider's namespace, such as `ANTHROPIC_`, `OPENAI_`, `GEMINI_`, `AWS_SECRET` or `OPENROUTER_`.

### VS Code's agent host

- `buildSubprocessEnv` gives Claude a sparse environment in proxy mode: `HOME`, `USERPROFILE` and a few of its own names, with `ANTHROPIC_API_KEY` unset ([`claudeSdkOptions.ts`](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/claude/claudeSdkOptions.ts#L386-L412)).
- In native mode it gives the whole environment, less the `VSCODE_` and `ELECTRON_` names, so the person's own credentials reach the CLI.
- A terminal of the agent host starts from the whole environment ([`agentHostTerminalManager.ts`](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostTerminalManager.ts#L323)).

## What ahpd has today

### The ACP spawn

- `connectAcp` spawns the server with `{ ...process.env, ...options.env }` ([`code://packages/agent-acp/src/connection.ts#L214-L231`](../../packages/agent-acp/src/connection.ts#L214-L231)). Its comment says a server "finds its own `PATH` and its own credentials unless something named one".
- A session's server goes through `connectAcp` on this host and through a machine's program, such as `docker exec` ([`code://packages/agent-acp/src/session/opening.ts#L664-L681`](../../packages/agent-acp/src/session/opening.ts#L664-L681)). On this host, the record's `env` and the start's `env` go over the daemon's. Through a machine, only the machine's `env` goes over it.
- A catalog read spawns the server through `connectAcp` too ([`code://packages/agent-acp/src/catalog.ts#L482-L491`](../../packages/agent-acp/src/catalog.ts#L482-L491)).
- A record's `env` is described as "merged over the daemon's own", and a value may be a `$secret` reference to the vault ([`code://packages/agent-acp/src/plugin.ts#L117`](../../packages/agent-acp/src/plugin.ts#L117)).
- The only `env` the host gives a backend is the chat's helper variables, on this host only ([`code://packages/sdk/src/host/spawn.ts#L1196`](../../packages/sdk/src/host/spawn.ts#L1196)).
- No `childEnvPass`, `AHPD_CHILD_ENV_PASS` or credential-name check exists in `packages`.

### What ahpd has for shells

- `shellEnv` is an operator's map over the daemon's environment. A name set to text is set, and a name set to `null` is removed ([`code://packages/sdk/src/machines/shellenv.ts#L1-L41`](../../packages/sdk/src/machines/shellenv.ts#L1-L41)).
- It reaches the host terminals and the Claude backend's Bash commands ([`code://docs/sdk/HOST.md#L120`](../../docs/sdk/HOST.md#L120)). A host terminal gets `shellEnvOf(process.env, shellEnv)` ([`code://packages/sdk/src/machines/terminals.ts#L421`](../../packages/sdk/src/machines/terminals.ts#L421)).
- So `shellEnv` removes names one by one. It does not start from an allowlist.

### Every other spawn that hands over the daemon's environment

`packages/*/src` spreads `...process.env` into a child's environment in these places, apart from `connectAcp`:

| Where | What it runs | The child is an agent or runs an agent |
|---|---|---|
| `agent-claude/src/options.ts:455` | the Claude CLI, when the record names `env` | yes |
| `agent-claude/src/usage.ts:33` | a Claude CLI query that reads a login's usage | yes, with no session |
| `agent-claude/src/spawn.ts:158` | the program that reaches a machine, for a Claude CLI there | the client program only |
| `sdk/src/sessions/nested.ts:225` | the program that starts a host inside a machine | the client program only |
| `server/src/commands/join.ts:229` | a joined session's host process, on this machine | yes, the host runs agents |
| `computer/src/ssh.ts:222`, `:269` | `ssh` | no |
| `computer/src/template.ts:163`, `:192` | `docker` | no |
| `computer/src/libvirt.ts:87` | `virsh` and `virt-install` | no |
| `computer/src/login.ts:168` | `ssh-add` | no |
| `computer/src/plugin.ts:2053` | a command in a machine, through its runtime's program | the client program only |
| `computer/src/runtime.ts:1035`, `:2754` | `docker` | the client program only |
| `computer/src/devcontainer.ts:509`, `:890`, `:990`, `:1320` | the dev container CLI and `docker` | the client program only |
| `sdk/src/sessions/changes.ts:60`, `sdk/src/repo/git.ts:17`, `sdk/src/sessions/checkpoints.ts:33` | `git` | no |
| `server/src/daemon.ts:597` | the detached daemon of `ahpd start` | the daemon itself |
| `server/src/commands/restart.ts:459` | the successor check of `ahpd restart` | no |

- Three more spreads build an environment that no child gets. `computer/src/runtime.ts:1943` and `:3279` read `${localEnv:NAME}` from it, and `server/src/config.ts:1088` reads the configuration file's location from it.
- A machine's program, such as `docker` or `ssh`, does not hand its own environment into the machine. A value enters only as a `-e NAME` flag that a need declares.
- The Claude CLI with no record `env` gets `ctx.cliEnv ?? process.env` ([`code://packages/agent-claude/src/session/servers.ts#L198`](../../packages/agent-claude/src/session/servers.ts#L198)).
- pi runs in the daemon's process. Its shell tool lays the record's `env` over the command's own ([`code://packages/agent-pi/src/backend.ts#L325-L330`](../../packages/agent-pi/src/backend.ts#L325-L330)).

## Who writes

- No worktree of `/github/ahpd` has uncommitted changes to `connection.ts`, `spawn.ts`, `types/host.ts`, `config.ts` or `vault.ts`.
- Branch `acp/20261128-2009-an-acp-agent-shows-its-own-work` changes `spawn.ts`. Its plan is `planned` and its `implemented.md` exists. The pass list goes beside the helper variables, not into its own-turn code.
- Branch `host/20261101-0329-maycxc-union`, `fork/host-124-shell-integration` and the `maycxc` branches from 2026-10-27 to 2026-11-02 change `spawn.ts` or `types/host.ts`. They are older than 0.16.
- Plans `acp/20261128-2009-a-quiet-acp-server-ends-its-turn` and `acp/20261129-0131-a-request-ahpd-owes-has-a-bound` changed `connection.ts`, and each `implemented.md` exists. They change the server's output and requests, not its environment.
- Plan `acp/20261129-0949-an-acp-agent-reaches-mcp-through-the-host` is `planned` with an `implemented.md`, and adds `proxyServer` to the start in `spawn.ts`. The two meet in the same object, not the same field.
- beorn's fork carries both commits in `connection.ts`, `spawn.ts`, `types/host.ts`, `run.ts`, `config.ts` and `vault.ts`. A port is written again in ahpd from his code, so his next merge of ahpd meets the same lines.

## The change

- The allowlist covers every agent program that ahpd spawns (Softov, 2026-12-01):
  - the ACP server, on this host and through a machine's program;
  - the Claude CLI;
  - pi's shell tool;
  - the host terminals;
  - the host process of a joined node.
- All these spawns share one allowlist (Softov, 2026-12-01).
- Each spawn gets the allowlist of the daemon's names, with the record's own `env` over it, as `git://bcdbf7af3` does for `connectAcp`.
- The names held back are logged once per command, names only.
- A deployment names more of the daemon's environment in one pass list of exact names and `*` prefixes. The host lays the selected names into the `env` it gives each backend.
- An entry that looks like a credential stops the start. A name that a prefix selects is skipped when it looks like a credential.
- `looksLikeCredentialName` is one function in the sdk, used by the start check and by the spawn.
- A credential reaches an agent only through its record's `env`, as text or a `$secret` reference.

## Questions for the plan

- The plan must ask Softov whether the pass list is an environment variable or a config key, and how it relates to `shellEnv`.

## Open points

- Not checked: which ACP presets read a key from the daemon's environment today, such as `GEMINI_API_KEY`, and so need a record `env` after the change.
- Not checked: which names a machine's program needs that the allowlist leaves out, such as `DOCKER_HOST`, `DOCKER_CONTEXT`, `DOCKER_CONFIG` or `SSH_AUTH_SOCK`. An ACP server in a machine is spawned through that program.
- Not checked: the base environment of pi's shell tool before the record's `env` goes over it.
- Not checked: the environment the Claude Agent SDK gives the CLI when the query names no `env`.
