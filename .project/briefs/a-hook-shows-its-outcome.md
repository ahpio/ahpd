---
title: A hook shows its outcome
created: 2026-12-01
refs:
  - git://da2af9b01 - the commit of ahpd the facts were checked at, origin/main after 0.16.0
  - git://9f04a0193e28 - the commit of VS Code main the reference facts were checked at
  - git://661626d0e72f - VS Code's 1.148.0 tag, which has every key this brief uses
  - git://7fdf90a2db5d - VS Code shows a Copilot hook that failed, as a system notification of kind `hook`
  - "git://6c3586761387 - VS Code shows why a hook blocked a prompt, with `severity: 'error'`"
  - git://640f07ee44fa - VS Code shows a Copilot hook's warning
  - git://84a1fa0daa88 - VS Code marks a tool call a PreToolUse hook denied with `vscode.deniedByHook`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentSystemNotificationMeta.ts#L40-L80 - kind `hook`, the three outcomes, the hook record and the two severities
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentSystemNotificationMeta.ts#L111-L121 - where kind, severity and hook sit in a notification's `_meta`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentToolCallMeta.ts#L44-L45 - `vscode.deniedByHook` on a failed tool call
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentToolCallMeta.ts#L135-L141 - its shape, `{hookType, source?}`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/copilot/copilotHookNotices.ts - the three notices Copilot's session builds, and the failures it does not report
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/chat/browser/agentSessions/agentHost/stateToProgressAdapter.ts#L813-L874 - how the window draws each outcome, and its labels for Copilot's event names
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/chat/browser/agentSessions/agentHost/stateToProgressAdapter.ts#L2549-L2568 - the title of a call a hook denied
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/chat/common/promptSyntax/hookTypes.ts#L44-L56 - Copilot's event names, the only ones the window labels
  - npm://@anthropic-ai/claude-agent-sdk@0.3.325 - `sdk.d.ts#L1979-L1988` `includeHookEvents`; `#L5667-L5703` the three hook messages; `#L5705-L5730` `SDKInformationalMessage`; `#L6004-L6028` `SDKPermissionDeniedMessage`
  - "[code://packages/agent-claude/package.json#L64](../../packages/agent-claude/package.json#L64) - the SDK ahpd asks for, `^0.3.325`"
  - "[code://packages/agent-claude/src/session/query.ts#L604-L609](../../packages/agent-claude/src/session/query.ts#L604-L609) - ahpd's own callback hooks, on UserPromptSubmit and Stop"
  - "[code://packages/agent-claude/src/session/query.ts#L1139-L1368](../../packages/agent-claude/src/session/query.ts#L1139-L1368) - the system messages ahpd reads, none of them a hook's"
  - "[code://packages/agent-claude/src/session/stream.ts#L208-L213](../../packages/agent-claude/src/session/stream.ts#L208-L213) - ahpd's one system notification with a `_meta.kind`"
  - "[code://packages/sdk/src/vscoderootconfig.ts#L340-L346](../../packages/sdk/src/vscoderootconfig.ts#L340-L346) - `hooksEnabled`, declared and read by nothing"
  - "[code://.project/briefs/a-hook-shows-and-is-made.md](a-hook-shows-and-is-made.md) - the brief that lists hooks and writes them; this one shows what they did"
---

# A hook shows its outcome

A Claude session of ahpd runs the person's hooks, and a hook can fail, block a prompt, warn, or deny a tool call.
None of it shows in a VS Code chat on ahpd today.
A blocked prompt gets an empty answer, and a denied call reads as an ordinary failure.
VS Code's window now draws a hook's outcome from any host.
It reads a system notification of kind `hook`, and a key on a denied tool call.
The goal is ahpd's Claude backend sending both, from what the Claude Agent SDK reports.
Listing and writing hooks is the brief *A hook shows and is made*; this brief is about what a hook did.

## What others do

### VS Code's protocol keys, at `9f04a0193e28`

- A system notification with `_meta.kind: 'hook'` reports a hook. Its content is plain text, so any client shows it.
- `_meta.hook` is `{type?, outcome, source?, message?}`.
  - `type` is the hook event, as the agent names it.
  - `outcome` is `failed`, `blocked` or `warned`.
  - `source` is where the hook was loaded from.
  - `message` is the hook's reason or error.
- `_meta.severity` is `warning` or `error`. `error` means something stopped the request, such as a hook that blocked the prompt.
- A failed tool call carries `_meta['vscode.deniedByHook']: {hookType, source?}` when a person's hook denied it. `source` is there only when the hook failed and so denied the call.

### VS Code's host

- Only the Copilot session makes these. VS Code's Claude agent makes none, and does not set `includeHookEvents`.
- A failure with no hook source is not reported, because VS Code's own callback hooks make the same events.
- A blocked prompt is "A hook blocked this prompt: <reason>", with `severity: 'error'`.
- A failure is "The <event> hook from <source> failed: <error>", and a warning is "Warning from the <event> hook: <message>". Both have `severity: 'warning'`.
- A subagent's notice goes to the subagent's chat. A notice with no turn to show it goes into the next turn.

### VS Code's window

- The window reads these from any host. The 1.148.0 tag has the kind, the outcomes, the severities, `vscode.deniedByHook` and the drawing.
- A blocked prompt shows as an error, also with hook warnings off, because it is the only answer to the prompt.
- A failure or a warning shows as a warning with a "Disable Hook Warnings" button, only while `chat.hooks.showWarnings` is on.
- The window labels an event by Copilot's names only: `preToolUse` reads "Pre-Tool Use". Any other name shows as sent, or the window falls back to the notification's text.
- A call a hook denied is titled '"Read" blocked by Pre-Tool Use hook', and counted as blocked, not failed. A terminal call keeps its command as the title.

### The Claude Agent SDK, at ahpd's `0.3.325`

- `includeHookEvents: true` makes the SDK send `hook_started`, `hook_progress` and `hook_response` system messages for every hook event. It is `false` by default, and SessionStart and Setup are always sent.
- `hook_response` carries `hook_id`, `hook_name`, `hook_event`, `output`, `stdout`, `stderr`, an optional `exit_code`, and `outcome`: `success`, `error` or `cancelled`.
- `informational` carries `content` and a `level`: `info`, `notice`, `suggestion` or `warning`. Its type says it carries hook feedback, such as a UserPromptSubmit hook's block reason. `prevent_continuation` marks a Stop hook that denied going on.
- `permission_denied` carries `tool_name`, `tool_use_id`, `decision_reason_type`, `decision_reason` and `message`.
- The CLI in that SDK sets `decision_reason_type` from the denial's reason type. That type is `hook` when a PreToolUse or PermissionRequest hook decided.
- Claude names its events `PreToolUse`, `UserPromptSubmit`, `Stop` and so on, not Copilot's names.

## What ahpd has today

- ahpd asks for the SDK at `^0.3.325` ([`code://packages/agent-claude/package.json#L64`](../../packages/agent-claude/package.json#L64)), and does not set `includeHookEvents`.
- [`code://packages/agent-claude/src/session/query.ts#L1139-L1368`](../../packages/agent-claude/src/session/query.ts#L1139-L1368) reads these system messages: `init`, `compact_boundary`, the `task_*` messages, `background_tasks_changed`, `task_notification` and `api_retry`. It reads no `hook_*`, `informational` or `permission_denied` message.
- ahpd registers its own callback hooks on UserPromptSubmit and Stop ([`code://packages/agent-claude/src/session/query.ts#L604-L609`](../../packages/agent-claude/src/session/query.ts#L604-L609)).
- ahpd's only system notification with a `_meta.kind` is `responseRoundEnded` ([`code://packages/agent-claude/src/session/stream.ts#L208-L213`](../../packages/agent-claude/src/session/stream.ts#L208-L213)).
- No file in `packages/` names `deniedByHook`.
- `hooksEnabled` is declared, and nothing reads it ([`code://packages/sdk/src/vscoderootconfig.ts#L340-L346`](../../packages/sdk/src/vscoderootconfig.ts#L340-L346)).
- ahpw draws a system notification's text, with no severity, at ahpw `d452be4`.

## Who writes

- `packages/agent-claude/src/session/query.ts`: plans `claude/20261128-0534-one-cli-runs-a-conversation` and `claude/20261124-0943-an-mcp-servers-skills-show-and-load` changed it. Both are built and wait for review.
- The fork's `beorn/main` does not change `query.ts` or `stream.ts` at `da2af9b01`.
- The brief *A hook shows and is made* changes `customizations.ts`, not these files.

## The change

- The Claude backend reads the SDK's hook messages and sends VS Code's hook notification for each outcome:
  - a hook that failed, as `outcome: 'failed'` with `severity: 'warning'`;
  - a prompt a hook blocked, as `outcome: 'blocked'` with `severity: 'error'`, in the turn of that prompt;
  - a hook's warning, as `outcome: 'warned'` with `severity: 'warning'`.
- The content is plain text in VS Code's words, so a client that reads no `_meta` shows the whole notice.
- A failure of ahpd's own callback hooks is not shown as the person's hook.
- A tool call a PreToolUse hook denied carries `vscode.deniedByHook`, with the hook's source when the hook failed.
- `hooksEnabled` stays unread (Softov, 2026-11-30). Turning hooks on or off per plugin is an idea, not part of this brief.
- A 1.148 window and a window from VS Code main draw all of this from ahpd. ahpw can draw the severity once it reads it.

## Questions for the plan

- The plan must ask Softov whether hook events are named as Claude names them, such as `PreToolUse`, or as `preToolUse`.

## Open points

- Not checked: which SDK message a blocked prompt comes as, at `0.3.325`: `informational`, a `hook_response`, or both.
- Not checked: whether `permission_denied` is sent without a setting, and whether a hook's source reaches it.
- Not checked: what `hook_name` the SDK gives ahpd's own callback hooks, to tell them from the person's.
- Not checked: whether a hook warning, such as stderr on exit code 2 where that does not block, reaches `hook_response` or `informational`.
