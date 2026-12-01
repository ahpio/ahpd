---
title: The small VS Code fixes after 0.16
created: 2026-12-01
refs:
  - git://da2af9b01 - ahpd main when the facts were checked, release 0.16.0 and later merges
  - git://9f04a0193e28 - VS Code main when the facts were checked
  - "git://a26fd897f2a6 - VS Code: archiving and restoring a session or a chat moves its `modifiedAt`"
  - "git://a2ef4593ef6e - VS Code: a running command sends only its newest 80,000 characters"
  - "git://88ff9e3b9f5 - VS Code: a nested session's Session Changes defaults to its own chat"
  - "git://3baff76c6a8a - VS Code: the protocol copy that says unknown members are kept on automation patches"
  - "git://2c4e96a20fcb - VS Code: Send Later and scheduled chats"
  - "git://660fa762f2f7 - VS Code: a scheduled chat into an existing chat"
  - "git://4a9d2fae03f6 - VS Code: a window asks for `multipleChatProviders` in `initialize`"
  - "[code://packages/sdk/src/host/chatactions.ts#L47-L87](../../packages/sdk/src/host/chatactions.ts#L47-L87) - `sessionFlag`: an archive moves the bit and no time"
  - "[code://packages/sdk/src/host/chatactions.ts#L131-L158](../../packages/sdk/src/host/chatactions.ts#L131-L158) - `chatFlag`: the same for a chat"
  - "[code://packages/sdk/src/host/catalogue.ts#L651-L663](../../packages/sdk/src/host/catalogue.ts#L651-L663) - `modifiedOf`: a session's time from its chats, forward only"
  - "[code://packages/agent-pi/src/mapping.ts#L532-L555](../../packages/agent-pi/src/mapping.ts#L532-L555) - `bash_execution_update` sends the whole output on each delta"
  - "[code://packages/sdk/src/host/changesets.ts#L757-L770](../../packages/sdk/src/host/changesets.ts#L757-L770) - a chat's catalogue leaves out Session Changes"
  - "[code://packages/sdk/src/automations/automations.ts#L776-L826](../../packages/sdk/src/automations/automations.ts#L776-L826) - a patch merges its keys over the definition"
  - "[code://packages/server/src/scheduled.ts#L285-L305](../../packages/server/src/scheduled.ts#L285-L305) - the automation file writes every key of the definition"
  - "[code://packages/sdk/src/automations/onetime.ts#L1-L17](../../packages/sdk/src/automations/onetime.ts#L1-L17) - the one-time run kept under `_meta.ahpd.oneTimeRun`, and why"
  - "[code://packages/sdk/src/automations/targets.ts#L16-L24](../../packages/sdk/src/automations/targets.ts#L16-L24) - AHP's `target: chat`, which ahpd runs"
  - "[code://packages/sdk/src/host/handshake.ts#L627-L632](../../packages/sdk/src/host/handshake.ts#L627-L632) - the automation flags `initialize` advertises"
  - "[code://packages/sdk/src/host/handshake.ts#L490-L495](../../packages/sdk/src/host/handshake.ts#L490-L495) - `multipleChatProviders`, from the root config alone"
  - "[code://packages/sdk/src/vscoderootconfig.ts#L598-L599](../../packages/sdk/src/vscoderootconfig.ts#L598-L599) - the gate is on unless the root config says `false`"
  - "[code://UPSTREAM.md#L221](../../UPSTREAM.md#L221) - Pass 6, the open box on a nested session's Session Changes"
  - "https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostStateManager.ts#L136-L143 - `archivedModifiedAt`: now, and never before the current time"
  - "https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/codex/codexMapAppServerEvents.ts#L1021-L1033 - `appendStreamedOutput`: the live text bounded, the full output kept"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/codex/codexTerminalOutput.ts#L8-L19 - the limit of 80,000 characters
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/changesetUri.ts#L130-L170 - a chat that advertises its own Session Changes keeps it
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/changesetUri.ts#L418-L428 - peer chats advertise their own Session Changes
  - https://github.com/microsoft/agent-host-protocol/blob/5c4fd945/types/channels-automation/actions.ts#L25-L29 - unknown members are kept on replacement objects
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentHostAutomationsMeta.ts#L84-L161 - `vscode.scheduledChatExistingConversation`, `vscode.scheduledChat`, `vscode.oneTimeRun` and `purpose`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/sessions/providers/remoteAgentHost/browser/remoteAgentHostSessionsProvider.ts#L450-L451 - a remote host gets no one-time automations from the window
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/sessions/providers/agentHost/browser/localAgentHostSessionsProvider.ts#L209-L211 - the local host gets them
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentHostMultipleChatProvidersMeta.ts#L15-L17 - the window's `initialize` flag
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/protocolServerHandler.ts#L1161-L1164 - the host turns the gate on before it answers
---

# The small VS Code fixes after 0.16

Softov wants the small VS Code changes after 0.16 in one brief, one section of *The change* each.
Each one is a fix or a check on code ahpd has.
Two of them, the scheduled chat and the `multipleChatProviders` flag, reach a VS Code window only in part, as *What ahpd has today* says.

## What others do

VS Code main at `9f04a0193e28`, and AHP main at `5c4fd945`:

| Item | Commit | What VS Code does |
| --- | --- | --- |
| Archive time | `a26fd897f2a6` | Archiving or restoring a session or a chat moves its `modifiedAt` to now, never back, loaded or not, and keeps it. The window's Done list sorts by it. |
| pi command output | `a2ef4593ef6e` | Each output delta of a running command sends only the newest 80,000 characters, built from the bounded previous text. The full output is kept for the result. |
| Nested Session Changes | `88ff9e3b9f5` | A peer chat advertises its own Session Changes, scoped to its own edits, in place of the session's. |
| Automation patches | `3baff76c6a8a` | AHP main says a decoder keeps unknown members on a patch's replacement objects and their nested objects. A patch replaces an object whole. |
| Scheduled chat | `2c4e96a20fcb`, `660fa762f2f7` | Send Later writes a one-time automation marked `_meta['vscode.scheduledChat']`. Into an existing chat, the mark is `{conversation: {session, chat}}`, and the host advertises `vscode.scheduledChatExistingConversation`. |
| Scheduled chat, the run | `2c4e96a20fcb` | The host writes the run on the entry's `_meta['vscode.oneTimeRun']`, and `purpose: 'scheduledChat'` on the session origin. |
| `multipleChatProviders` | `4a9d2fae03f6` | A window flags `_meta['vscode.multipleChatProviders']` in `initialize`. The host turns its gate on before it answers, under the rules of a client's root config change. |

- The window offers one-time automations, Send Later among them, only on its local host.
  A remote provider sets `supportsOneTimeAutomation: false`.
- Before `4a9d2fae03f6`, a window connected again once its mirrored setting reached the host.

## What ahpd has today

- `sessionFlag` and `chatFlag` move the archive bit, tell the clients and mark the summary, and move no `modifiedAt` ([`code://packages/sdk/src/host/chatactions.ts#L47-L87`](../../packages/sdk/src/host/chatactions.ts#L47-L87), [`code://packages/sdk/src/host/chatactions.ts#L131-L158`](../../packages/sdk/src/host/chatactions.ts#L131-L158)).
- A session's `modifiedAt` comes from its chats' latest and moves forward only ([`code://packages/sdk/src/host/catalogue.ts#L651-L663`](../../packages/sdk/src/host/catalogue.ts#L651-L663)).
- pi's `bash_execution_update` adds each delta to the call's output and sends the whole output ([`code://packages/agent-pi/src/mapping.ts#L532-L555`](../../packages/agent-pi/src/mapping.ts#L532-L555)).
  Its comment cites VS Code's Codex code at `6b68d3fe7dd`, before the fix.
- A chat's changeset catalogue holds Branch, Uncommitted, This Turn and Compare Turns, and no Session Changes ([`code://packages/sdk/src/host/changesets.ts#L757-L770`](../../packages/sdk/src/host/changesets.ts#L757-L770)).
  The Pass 6 box is open ([`code://UPSTREAM.md#L221`](../../UPSTREAM.md#L221)).
- An automation patch merges its keys over the definition, so an unknown key of the patch is kept.
  An object the patch carries replaces the old one whole ([`code://packages/sdk/src/automations/automations.ts#L776-L826`](../../packages/sdk/src/automations/automations.ts#L776-L826)).
- The automation file writes every key of the definition, unknown ones included ([`code://packages/server/src/scheduled.ts#L285-L305`](../../packages/server/src/scheduled.ts#L285-L305)).
- So an unknown member, nested or not, survives a patch that does not name its object, and a restart.
- ahpd runs AHP's `target: chat` ([`code://packages/sdk/src/automations/targets.ts#L16-L24`](../../packages/sdk/src/automations/targets.ts#L16-L24)).
- ahpd keeps a one-time run under the definition's `_meta.ahpd.oneTimeRun`, not on the entry, and its comment says why ([`code://packages/sdk/src/automations/onetime.ts#L1-L17`](../../packages/sdk/src/automations/onetime.ts#L1-L17)).
- `initialize` advertises four automation flags, and no `vscode.scheduledChatExistingConversation` ([`code://packages/sdk/src/host/handshake.ts#L627-L632`](../../packages/sdk/src/host/handshake.ts#L627-L632)).
- A search for `vscode.scheduledChat`, `oneTimeRun` on the entry and `purpose` on a session origin in `packages` finds none.
- `initialize` answers `multipleChatProviders` from the root config alone, and reads no flag from the client ([`code://packages/sdk/src/host/handshake.ts#L490-L495`](../../packages/sdk/src/host/handshake.ts#L490-L495)).
- The gate is on unless the root config sets it to `false` ([`code://packages/sdk/src/vscoderootconfig.ts#L598-L599`](../../packages/sdk/src/vscoderootconfig.ts#L598-L599)).
  So the flag changes something only where an operator turned the gate off.

## Who writes

- `packages/sdk/src/host/chatactions.ts`: `host/20261128-2009-archive-and-agent-off-sleep` is built and waits for review.
  It changes `sessionFlag`'s archive sleep.
- `packages/sdk/src/host/chatactions.ts` and `packages/sdk/src/host/catalogue.ts`: `beorn/main` changes 20 and 228 lines.
- `packages/agent-pi/src/mapping.ts`: `host/20261124-0930-a-reasoning-part-says-how-long-it-took` is built and waits for review.
  No branch changes the `bash_execution_update` case.
- `packages/sdk/src/host/changesets.ts`: `host/20261124-0942-a-changeset-file-says-it-is-being-edited` is built and waits for review.
- `packages/sdk/src/host/handshake.ts`: `beorn/main` changes 18 lines, one of them in the `initialize` result's `_meta`.
  Three planned `claude/` plans change `authenticate`.
- `packages/sdk/src/automations/` and `packages/server/src/scheduled.ts`: no branch changes them.

## The change

### Archive time

- Archiving or restoring a session or a chat moves its `modifiedAt` to now, never back, for a session loaded or asleep, and keeps it.

### pi command output

- Each `bash_execution_update` sends only the newest 80,000 characters of the output, and the full output is kept for the result.

### Nested Session Changes

- A chat other than the session's default advertises its own Session Changes, scoped to its own edits, in its catalogue.

### Automation patches

- A test checks that a patch with an unknown nested field keeps it, through the store and its file.

### Scheduled chat

- `initialize` advertises `vscode.scheduledChatExistingConversation` where automations are on.
- A definition marked `_meta['vscode.scheduledChat']` with a `conversation` runs into that chat, as `target: chat` does.
- The run is said on the entry's `_meta['vscode.oneTimeRun']`, and a scheduled chat's session origin says `purpose: 'scheduledChat'`.
- A 1.148 window offers Send Later only on its local host, so this reaches ahpd's own clients and later windows.

### `multipleChatProviders`

- `initialize` reads `_meta['vscode.multipleChatProviders']` and turns the gate on before it answers, where the client may change the root config.

## Questions for the plan

- The plan must ask Softov whether a window's `initialize` flag may turn on `multipleChatProviders` where an operator set it off.
- The plan must ask Softov whether ahpd writes VS Code's `vscode.oneTimeRun` key beside its own key.

## Open points

- Not checked: whether pi's `tool_execution_update` for the bash tool also sends the whole output on each update.
- Not checked: how ahpd keeps a chat's `modifiedAt` for a session that is asleep.
- Not checked: whether ahpw or ahpc reads `modifiedAt` to sort archived sessions.
