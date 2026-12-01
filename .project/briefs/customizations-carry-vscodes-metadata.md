---
title: Customizations carry VS Code's metadata
created: 2026-12-01
refs:
  - git://da2af9b01 - the commit of ahpd the facts were checked at, origin/main after 0.16.0
  - git://9f04a0193e28 - the commit of VS Code main the reference facts were checked at
  - git://661626d0e72f - VS Code's 1.148.0 tag, checked for which of these a 1.148 window reads
  - git://56cd2a580a56 - a custom agent names its models and its reasoning effort
  - git://d42ecd20c5f7 - the agent's `_meta` keys, read by the window
  - git://2c3453e4f157 - the agent's input hint
  - git://d8a60e5ee08b - the agent's message in an empty chat
  - git://036980bb5118 - a plugin's commands as `prompt` children, and `vscode.sourceUri` on every synced child
  - "git://3b3a1fb896c1 - a skill completion as a resource attachment with `displayKind: 'skill'`"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentCustomizationMeta.ts#L17-L38 - the agent `_meta` keys
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentCustomizationMeta.ts#L95-L106 - `withCustomizationSourceUri`, on every child but an MCP server
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentPlugins/common/pluginParsers.ts#L1308-L1334 - `parseAgentFile`, the frontmatter keys read
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentPlugins/common/pluginParsers.ts#L393-L405 - `makeAgentCustomization`, the `model` field and the `_meta`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentPlugins/common/pluginParsers.ts#L1263-L1290 - `readAgentComponents`, which VS Code's Claude scan uses
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/claude/customizations/scan/claudeAgentSkillScan.ts#L71 - VS Code's Claude agents built with that parser
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentPlugins/common/pluginParsers.ts#L1546-L1557 - a plugin's `commands/*.md` as `prompt` children
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostSkillCompletionProvider.ts#L71-L87 - the skill completion in the resource shape
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/claude/claudePromptResolver.ts#L56 - Claude's prompt skips a skill resource
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/attachedLocalPaths.ts#L24 - a skill resource gets no read grant
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentCompletionAttachmentMeta.ts#L56-L90 - the command shape, still read, and the old skill shape, deprecated
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/browser/agentHostOlderHostCompatibility.ts#L26-L31 - the old skill shape, read from a VS Code host only
  - "[code://packages/agent-claude/src/session/customizations.ts#L376-L389](../../packages/agent-claude/src/session/customizations.ts#L376-L389) - a Claude agent's row, with no `model` and no `_meta`"
  - "[code://packages/agent-claude/src/session/customizations.ts#L170-L177](../../packages/agent-claude/src/session/customizations.ts#L170-L177) - a skill with no file, under `agent-builtin:`"
  - "[code://packages/agent-claude/src/session/customizations.ts#L304-L305](../../packages/agent-claude/src/session/customizations.ts#L304-L305) - a skill's uri, its `SKILL.md`"
  - "[code://packages/agent-claude/src/session/disk.ts#L25-L36](../../packages/agent-claude/src/session/disk.ts#L25-L36) - what ahpd reads of a file's frontmatter: the description, and a rule's paths"
  - "[code://packages/sdk/src/plugins/pluginparts.ts#L462-L509](../../packages/sdk/src/plugins/pluginparts.ts#L462-L509) - `partsOf`, a plugin's agents, skills, rules, hooks and servers"
  - "[code://packages/sdk/src/host/tooling.ts#L1032-L1042](../../packages/sdk/src/host/tooling.ts#L1032-L1042) - a synced plugin's children, named by the host's copy"
  - "[code://packages/sdk/src/host/sessionmethods.ts#L1088-L1127](../../packages/sdk/src/host/sessionmethods.ts#L1088-L1127) - the skills and prompts a completion offers, and the list without files"
  - "[code://packages/sdk/src/host/sessionmethods.ts#L1188-L1225](../../packages/sdk/src/host/sessionmethods.ts#L1188-L1225) - every completion in the command shape"
  - "[code://packages/sdk/src/host/attachments.ts#L102-L106](../../packages/sdk/src/host/attachments.ts#L102-L106) - a resource attachment ahpd rewrites, any but a folder"
  - "[code://packages/sdk/src/host/attachments.ts#L118-L130](../../packages/sdk/src/host/attachments.ts#L118-L130) - the files a message names, handed to a computer"
  - "[code://packages/sdk/src/resources/attachments.ts#L120-L137](../../packages/sdk/src/resources/attachments.ts#L120-L137) - `partsOf`, which names a resource it does not read as a reference"
---

# Customizations carry VS Code's metadata

VS Code's host now sends more about a customization, and its window uses it.
A custom agent names its models, effort, input hint and empty-chat message.
A plugin's commands are its children, and a child of a synced plugin names the client's file.
A skill completion is a link to the skill's file.
ahpd sends none of this, and would read a skill link as a file to show the agent.
The goal is ahpd's customizations and completions in VS Code's shapes, so the window applies them on ahpd as it does on its own host.

## What others do

All facts are VS Code's at `9f04a0193e28`.

### A custom agent's `_meta`

- An agent customization's `_meta` can carry these keys:
  - `vscode.models`, the ordered model alternatives;
  - `vscode.reasoningEffort`;
  - `vscode.modelPolicy`, `preferred` or `required`;
  - `vscode.argumentHint`, the input placeholder;
  - `vscode.welcomeMessage`, shown in an empty chat;
  - `vscode.assistedApprovalInstructions`, for Assisted approvals only.
- The parser reads them from the agent file's frontmatter: `model` as a string or a list, `reasoning-effort`, `model-policy` and `argument-hint`. Under a `vscode:` block it reads `welcome-message` and `assisted-approval-instructions`.
- The first model also goes in the protocol's own `model` field. `vscode.models` is set only for two models or more.
- VS Code's Claude agent scan uses that parser, so VS Code's Claude file agents carry the keys.
- Picking the agent applies its model and effort to the chat. `required` limits the model picker and refuses a send without one of the models.
- The window reads the keys in its common agent host code, for any host. The 1.148.0 tag has the keys and the parser.

### A plugin's children

- A plugin's `commands/*.md` files become `prompt` children. A dotfile is skipped, and the name is the file name without its extension.
- A child of a plugin the window synced carries `_meta['vscode.sourceUri']`, the client's file it came from. Every child type has it but an MCP server.
- The Customizations editor now draws a published plugin's children from what the host sends. It reads a plugin folder itself only for a draft the host has not published.
- The 1.148.0 tag has `vscode.sourceUri` on agents only, and no `prompt` children of a plugin.

### A skill completion

- A skill completion is `{type: 'resource', uri, label: '/name', displayKind: 'skill'}`. Its `_meta` holds only `description` and `argumentHint`.
- The window shows a skill link that opens the file.
- Claude, Codex and Copilot skip a `displayKind: 'skill'` resource when they build the prompt. It gives no sandbox read grant.
- The old shape, a simple attachment with `_meta.uri`, is deprecated since 2026-11-12. The window reads it only from history and from a VS Code host.
- A simple attachment with `_meta.command`, and `isSkill` optional, is still read from any host.
- The 1.148.0 tag has the resource shape and the skip.

## What ahpd has today

- A Claude agent's row carries `type`, `id`, `name`, `uri`, `enabled` and `description`, with no `model` and no `_meta` ([`code://packages/agent-claude/src/session/customizations.ts#L376-L389`](../../packages/agent-claude/src/session/customizations.ts#L376-L389)).
- ahpd reads a file's description from its frontmatter, and a rule's paths ([`code://packages/agent-claude/src/session/disk.ts#L25-L36`](../../packages/agent-claude/src/session/disk.ts#L25-L36)). It reads no `model`, `reasoning-effort`, `model-policy`, `argument-hint` or `vscode:` block of an agent.
- No file in `packages/` names `vscode.models`, `vscode.modelPolicy`, `vscode.reasoningEffort`, `vscode.argumentHint`, `vscode.welcomeMessage` or `vscode.sourceUri`.
- A plugin's parts are its agents, skills, rules, hooks and servers, with no commands ([`code://packages/sdk/src/plugins/pluginparts.ts#L462-L509`](../../packages/sdk/src/plugins/pluginparts.ts#L462-L509)).
- A synced plugin's children are named by the host's copy ([`code://packages/sdk/src/host/tooling.ts#L1032-L1042`](../../packages/sdk/src/host/tooling.ts#L1032-L1042)), so a window shows the host copy's path.
- Every skill completion is a simple attachment with `_meta.command`, and `isSkill: true` for a skill ([`code://packages/sdk/src/host/sessionmethods.ts#L1188-L1225`](../../packages/sdk/src/host/sessionmethods.ts#L1188-L1225)).
- The skills offered come from the session's customization leaves, each with its `uri` ([`code://packages/sdk/src/host/sessionmethods.ts#L1088-L1127`](../../packages/sdk/src/host/sessionmethods.ts#L1088-L1127)). The backend-wide fallback list has no `uri`.
- A skill's `uri` is its `SKILL.md`. A skill with no file gets an `agent-builtin:/skill/<name>` uri ([`code://packages/agent-claude/src/session/customizations.ts#L170-L177`](../../packages/agent-claude/src/session/customizations.ts#L170-L177), [`code://packages/agent-claude/src/session/customizations.ts#L304-L305`](../../packages/agent-claude/src/session/customizations.ts#L304-L305)).
- A `resource` attachment that is not a folder is one ahpd rewrites ([`code://packages/sdk/src/host/attachments.ts#L102-L106`](../../packages/sdk/src/host/attachments.ts#L102-L106)). A file in the session's folder that a message names goes to a computer ([`code://packages/sdk/src/host/attachments.ts#L118-L130`](../../packages/sdk/src/host/attachments.ts#L118-L130)).
- [`code://packages/sdk/src/resources/attachments.ts#L120-L137`](../../packages/sdk/src/resources/attachments.ts#L120-L137) names a resource it does not read under "The user provided the following references". So a skill resource would reach the agent as a reference to its `SKILL.md`.
- ahpw's `src/resources/sessions/host-commands.ts` reads completions in the command shape only, at ahpw `d452be4`.

## Who writes

- The fork's `beorn/main` changes `pluginparts.ts` and `sessionmethods.ts`. Its commit `0dd84de8d` builds an MCP server's customization in one place, and ahpd does not have it.
- The fork's branch `beorn/fix/acp-image-reference-diagnostics` changes `packages/sdk/src/resources/attachments.ts`.
- The fork's branches `beorn/dev19/38500-renewal` and `beorn/upstream/38500-expiry-state` change `customizations.ts`.
- Plan `claude/20261124-0943-an-mcp-servers-skills-show-and-load` changed `customizations.ts`. It is built and waits for review.
- The brief *A hook shows and is made* changes `customizations.ts` too.
- In ahpw no other branch or worktree changes `host-commands.ts` at `d452be4`.

## The change

- A custom agent read from a file carries VS Code's keys in its `_meta`, from the same frontmatter keys VS Code reads. The first model also goes in its `model` field.
  - This covers Claude's file agents and a plugin's agents.
  - A 1.148 window and a window from VS Code main apply them on ahpd.
- A plugin's `commands/*.md` files are `prompt` children, named as VS Code names them.
- A child of a synced plugin carries `vscode.sourceUri`, the client's file, for every child type but an MCP server.
  - A window from VS Code main reads both. A 1.148 window reads `vscode.sourceUri` on agents only.
- Skill completions switch to the resource shape. A skill with no file keeps the command shape. ahpw's `host-commands.ts` changes with it (Softov, 2026-11-30).
- ahpd skips a `displayKind: 'skill'` resource when it reads a message's attachments. It writes no copy of it, names it to no agent and hands it to no computer.
- A 1.148 window and a window from VS Code main show the skill link from ahpd.

## Questions for the plan

- The plan must ask Softov whether the host applies an agent's model and effort itself, for ahpw, or only publishes the keys.

## Open points

- Not checked: whether the Claude CLI reads `model`, `reasoning-effort` and `model-policy` in an agent file itself, beside the window applying them.
- Not checked: whether a VS Code window already sends a skill resource to ahpd today, for example from a restored draft.
