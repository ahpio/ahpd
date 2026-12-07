---
title: An ACP agent installs and signs in from a client, with progress
created: 2026-12-06
refs:
  - git://23334533e - the commit of ahpd the facts were checked at
  - "[code://packages/sdk/src/agents/channel.ts#L131-L134](../../packages/sdk/src/agents/channel.ts#L131-L134) - `x-ahpd/agents/install` and its grant, `config:change`"
  - "[code://packages/sdk/src/agents/channel.ts#L564-L572](../../packages/sdk/src/agents/channel.ts#L564-L572) - `offersOf`: a record offers `install` while it is on, its program is missing and its agent ships a line"
  - "[code://packages/sdk/src/agents/channel.ts#L1419-L1470](../../packages/sdk/src/agents/channel.ts#L1419-L1470) - `installOne`: runs the line once, answers only at the end, raises an `install` alert on failure"
  - "[code://packages/sdk/src/agents/channel.ts#L1534-L1551](../../packages/sdk/src/agents/channel.ts#L1534-L1551) - `operationsOf`: every agent operation is listed with `status: 'idle'`, also while it runs"
  - "[code://packages/agent-acp/src/install.ts#L19-L26](../../packages/agent-acp/src/install.ts#L19-L26) - `INSTALL_LIMIT_MS`, 10 minutes, and the output cut to its last 8000 characters"
  - "[code://packages/sdk/src/host/sessionmethods.ts#L1474-L1494](../../packages/sdk/src/host/sessionmethods.ts#L1474-L1494) - the host already sends `root/progress` for a `createSession` that makes a machine"
  - "[code://packages/agent-acp/src/connection.ts#L346-L361](../../packages/agent-acp/src/connection.ts#L346-L361) - the client capabilities the bridge advertises: no `auth`"
  - "[code://packages/agent-acp/src/adapter.ts#L59-L73](../../packages/agent-acp/src/adapter.ts#L59-L73) - an `acp-login` sends `authenticate` with a method id, the only sign-in the bridge does"
  - "[code://packages/agent-acp/src/presets.ts#L304-L319](../../packages/agent-acp/src/presets.ts#L304-L319) - the `antigravity` row: `gemini-api-key` when `GEMINI_API_KEY` is set, no other sign-in"
  - "[code://packages/sdk/src/host/terminals.ts#L66-L100](../../packages/sdk/src/host/terminals.ts#L66-L100) - `HeldShellOptions`: the host opens a terminal of its own that runs one command, which a client can attach to"
  - "[code://packages/sdk/src/types/kinds.ts#L98-L103](../../packages/sdk/src/types/kinds.ts#L98-L103) - a `long` operation answers a process at once, on list kinds only"
  - "[code://packages/sdk/src/types/lists.ts#L182-L235](../../packages/sdk/src/types/lists.ts#L182-L235) - a process: lifecycle, `progress` from 0 to 1, log lines, stop"
  - git://d018bea - ahpw at the commit checked
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/chat/browser/agentSessions/agentHost/agentHostDownloadProgress.ts#L63-L127 - VS Code draws `root/progress` as one notification
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentSdkDownloader.ts#L490-L573 - VS Code's SDK download and its events
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/agentSdkSetup.ts#L17-L64 - VS Code's setup status per agent, on the root config
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/chat/browser/agentSessions/agentHost/agentHostSdkSetupNotification.ts#L192-L237 - VS Code's "Download the {0} Agent" banner
  - https://antigravity.google/docs/ide/extensions/acp/ - `agy acp --login` and the `terminal-login` method, read on 2026-12-06
  - https://agentclientprotocol.com/protocol/v1/initialization - ACP `authMethods`, and `AuthMethodTerminal` in `@agentclientprotocol/sdk` 1.8.0
---

# An ACP agent installs and signs in from a client, with progress

Softov wants an ACP agent whose program is missing to offer its install from a client. The install shows while it runs, as VS Code shows "Downloading Claude Agent". He also wants an agent to offer its sign-in the same way, since `agy acp --login` signs Antigravity in. Both run on the host, so a person on a phone or a browser can set an agent up with no shell on the host.

## What others do

**VS Code** at `9f04a0193e28` downloads the Claude Agent SDK and the Codex SDK into a cache. It does not install a CLI.

- The agent host sends `root/progress` with `{ channel, progressToken, progress, total?, message }`. The token is the package id, and the message is `"Downloading {0} Agent"`, localized on the host.
- The workbench opens one `ProgressLocation.Notification` per token, titled with the message. It shows `"{0}%"` when the total is known, else `"{0} MB"`. It closes on the frame where `progress >= total`.
- The host sends that last frame on success and on failure alike. A failure reaches the person through the session failing, not through the notification. The notification has no cancel.
- The setup state of each agent is a root config value, `vscode.agentSdkSetup.status.<agent>`: `notDownloaded`, `downloadOnUse`, `downloading` or `ready`. A client asks for a download by setting `vscode.agentSdkSetup.downloadRequest` with a nonce.
- A banner in the chat input says `"Download the {0} Agent"` with a `Download` button. Once the SDK is there and no account is found, it offers `"Sign in to {0}"` or `"Sign in to GitHub"`.
- A `createSession` that fails on auth asks the person to sign in and tries once more.

**ACP** lists sign-in methods in the `initialize` answer's `authMethods`. A method is one of two types:

- `agent`, the default: the client calls `authenticate` with its id, and the agent signs in.
- `terminal`: the client runs the agent's command again in an interactive terminal, with the method's `args` and `env`. A zero exit is a sign-in. The agent offers it only to a client whose `clientCapabilities.auth.terminal` is `true`. The client never passes it to `authenticate`.

**Antigravity** documents five methods for `agy acp`: `oauth-personal`, `oauth-business`, `gemini-api-key`, `agent-platform` and `terminal-login`. `terminal-login` pastes a code in a terminal and works over SSH, and is offered only to a client with terminal auth. `agy acp --login` does the same sign-in and exits. `agy acp` then reuses the cached credentials.

## What ahpd has today

- **The install operation exists.** #700 added `x-ahpd/agents/install` and the `install` operation on `x-ahpd-agents://`. It is offered while the record is on, its program is missing and the agent ships a line. It needs `config:change`, asks a confirmation, and runs only the shipped row's line, never the record's own text.
- **An install shows nothing while it runs.** The call answers only when the line ends, up to 10 minutes later. Every agent operation is listed as `idle`, also while an install runs. A failure raises an `install` alert with the last line. The output is in the answer, cut to 8000 characters.
- **ahpw draws the button and not the run.** Its agent buttons come from the operations the host lists. So `Install` shows to a person with the grant. Its `AGENTS` table names no install method. Nothing in ahpw reads `root/progress`, and the answer's output is not shown.
- **The host has a progress notification.** `createSession` with a `progressToken` sends `root/progress` while a machine is made, and a last frame with `total`. Nothing else sends it.
- **The host has a progress model for long work.** A list kind's `long` operation answers a process at once. A process has a lifecycle, a `progress` from 0 to 1, log lines and a stop. The agents channel is not a list kind and does not use it.
- **The bridge signs in only with `authenticate`.** An `acp-login` or a preset names a method id, and the bridge sends `authenticate` after `initialize`. The bridge does not advertise `auth.terminal`, so an agent never offers it a `terminal` method. The `antigravity` row signs in only with `GEMINI_API_KEY`.
- **The host can run a command in a terminal.** `heldShell` opens a host terminal that runs one command with its own `args` and `env`. A client lists it on the root and attaches to it.

## Who writes

| Writer | Files | What the change does to it |
| --- | --- | --- |
| #702, Softov's, open | `packages/agent-acp/src/plugin.ts` | The change adds no plugin option there unless a record needs one. If it does, it merges after #702. |
| ahpw, `main` | `src/bridges/agents.ts`, `src/resources/agents/`, `src/resources/operations/` | The client half: the progress notification, the sign-in terminal and the install output. It is a change in ahpw, made after the host side. |
| MayCXC's ACP work, merged as #691 and #692 | `packages/agent-acp/src/presets.ts`, `logins.ts`, `antigravity.ts` | The change adds a sign-in to the `antigravity` row. No branch of theirs is open. |

## The change

- An install reports progress while it runs. The host sends `root/progress` with a token per install, titled "Installing <agent name>", with the line the install last wrote as its message. A last frame with `total` ends it, on success and on failure, as VS Code does.
- An agent's row says its install is running. The `install` operation's status reads `running` for that record until the line ends, and a second install stays refused.
- A finished install keeps what it wrote where a client can read it, for a failure at least, beside the `install` alert.
- An ACP agent whose server offers a `terminal` sign-in method offers a `login` operation on its row. The bridge advertises `auth.terminal` so a server offers that method.
- A row may name its own terminal sign-in where the server offers none before it is signed in. The `antigravity` row names `agy acp --login`.
- `login` runs the agent's command with the method's `args` and `env` in a host terminal. The person who asked attaches to it, follows the sign-in, and pastes the code. A zero exit drops the sign-in alert and checks the agent again.
- `login` asks the same grant as `install`, `config:change`, because it signs the daemon's user in for every person who uses the agent.
- ahpw draws `root/progress` as one notification per token. It shows the output of a failed install, and opens the terminal a `login` answers.

## Open points

- **Where progress lives.** `root/progress` is the protocol's, and VS Code draws it. A process on `x-ahpd-processes://` keeps log lines and can stop, but the agents channel is no list kind, and ahpw draws no process yet. Softov chooses.
- **Install in a terminal.** The install could run in a host terminal too. A person then sees every line as it is written, and the notification links to it. This is more output than VS Code shows, and the line runs a vendor's script with a live terminal attached.
- **Who sees the sign-in terminal.** The terminal shows a sign-in URL and takes a code. Only the person who asked should attach to it. The host's terminal claim may already hold that; not checked.
- **A login of an `acp-login` connector.** A connector may have its own `env`, such as a `HOME` for an isolated profile. It could run `login` with that `env`. Then the sign-in lands in that profile and not in the daemon user's. Not designed.
- **`agy` is not installed here.** Nobody read the `authMethods` of a real `agy acp` handshake. That it offers `terminal-login` to a client with `auth.terminal` is the docs' word only.
- **Other agents.** Which other rows offer a terminal sign-in, such as `gemini` or `copilot`, was not checked.
