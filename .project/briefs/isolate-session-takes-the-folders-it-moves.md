---
title: isolate_session takes the folders it moves
created: 2026-12-01
refs:
  - git://da2af9b01 - ahpd main when the facts were checked, release 0.16.0 and later merges
  - git://9f04a0193e28 - VS Code main when the facts were checked
  - "git://acc56cf876e8 - VS Code: worktrees for the other folders of a chat of several folders, and `worktreeFolders`"
  - "git://03643810775d - VS Code: `worktreeFolders` only for a session of two or more folders, and never as a picker of its own"
  - "git://5001c29e75ef - VS Code: `vscode.isolatedChatWorktrees` on the session summary"
  - "[code://packages/sdk/src/tools/session.ts#L875-L914](../../packages/sdk/src/tools/session.ts#L875-L914) - `isolate_session`, which takes no arguments"
  - "[code://packages/sdk/src/host/tooling.ts#L2560-L2575](../../packages/sdk/src/host/tooling.ts#L2560-L2575) - `setWorkspace`, the move kept until the turn ends"
  - "[code://packages/sdk/src/host/sessionconfig.ts#L101-L115](../../packages/sdk/src/host/sessionconfig.ts#L101-L115) - `isolation`, `folder` or `worktree`, with no `worktreeFolders`"
  - "[code://packages/sdk/src/host/common.ts#L123-L127](../../packages/sdk/src/host/common.ts#L123-L127) - `HOSTS_OWN`, the session config keys the host takes"
  - "[plans/host/20261110-0813-an-agent-isolates-its-chat/plan.md](../plans/host/20261110-0813-an-agent-isolates-its-chat/plan.md) - the built plan, read against VS Code `171e90619`"
  - "[code://UPSTREAM.md#L38](../../UPSTREAM.md#L38) - Pass 8, the open `isolate_session` box"
  - "https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/sessionIsolationTools.ts#L38-L65 - the tool: a required `folders` array, and VS Code's description"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/sessionIsolationTools.ts#L67-L115 - the checks, the moves it schedules, and its answers
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/sessionConfigKeys.ts#L40-L48 - `worktreeFolders`, `primary` or `all`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L2051-L2060 - with `all`, the first send makes a worktree for each other Git folder
  - "https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L2076-L2125 - `_isolateSessionFolders`: one worktree per checkout, a folder that fails stays in place"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L11788-L11800 - the property and its default, where the session schema is made
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/state/sessionState.ts#L2203-L2227 - `vscode.isolatedChatWorktrees` and its helpers
---

# isolate_session takes the folders it moves

Softov wants `isolate_session` to take VS Code's input, so an agent that follows VS Code's description is not refused.
VS Code's tool now requires a `folders` array, and ahpd's throws "isolate_session takes no arguments".
The same VS Code change adds a session config key, `worktreeFolders`, and a session summary key, `vscode.isolatedChatWorktrees`.

## What others do

VS Code main at `9f04a0193e28`:

- `isolate_session` requires `folders`: at least one absolute path of the chat's folders, each a local Git checkout not yet in a worktree.
- The description tells the agent to pass the shared checkouts it is about to change, before any tool that changes files there.
- It also tells the agent to pass the chat's own folder when the person asks to go on in a new worktree.
- A call that names a folder twice, a folder the chat cannot move, or any other argument is refused.
  The refusal lists the folders the agent can pass.
- When `folders` holds the chat's main folder, the chat moves to a new worktree.
  The other folders in `folders` get worktrees of their own after the turn ends.
- When `folders` holds only other folders, those folders get worktrees after the turn ends, and the chat stays.
- Folders in the same checkout share one worktree.
- The tool stays deferred and for top-level chats only.
- The session config key `worktreeFolders` is `primary`, the default, or `all`.
- With worktree isolation and `all`, the first send makes a worktree for every other Git folder the session starts with.
  A folder that is not in Git, or whose worktree fails, stays in place.
- `worktreeFolders` is offered unless the session is known to start with fewer than two folders (`03643810775d`).
  A window never shows it as a picker of its own.
- The session summary lists in `_meta['vscode.isolatedChatWorktrees']` the worktrees the host made for chats that alone moved, as `file` URIs.
- A worktree is listed only while it belongs to the session's project, and moves with its chat to another session.
- The editor window follows the shown chat's own folder from that list, and its Worktrees view offers those worktrees.

## What ahpd has today

- `isolate_session` takes no arguments, and refuses any with "isolate_session takes no arguments." ([`code://packages/sdk/src/tools/session.ts#L875-L914`](../../packages/sdk/src/tools/session.ts#L875-L914)).
- It needs a chat working in one local Git folder, and moves that chat to a new worktree after the turn ends.
- The description is VS Code's at `171e90619`, before the `folders` input.
- The move is kept by `setWorkspace` until the turn ends ([`code://packages/sdk/src/host/tooling.ts#L2560-L2575`](../../packages/sdk/src/host/tooling.ts#L2560-L2575)).
- The session schema offers `isolation`, `folder` or `worktree`, and no `worktreeFolders` ([`code://packages/sdk/src/host/sessionconfig.ts#L101-L115`](../../packages/sdk/src/host/sessionconfig.ts#L101-L115)).
- `HOSTS_OWN` lists the worktree keys the host takes, and no `worktreeFolders` ([`code://packages/sdk/src/host/common.ts#L123-L127`](../../packages/sdk/src/host/common.ts#L123-L127)).
- A search for `worktreeFolders` and `isolatedChatWorktrees` in `packages` finds nothing.
- The plan that built the tool is [host/20261110-0813-an-agent-isolates-its-chat](../plans/host/20261110-0813-an-agent-isolates-its-chat/plan.md), and the Pass 8 box is still open ([`code://UPSTREAM.md#L38`](../../UPSTREAM.md#L38)).

## Who writes

- `packages/sdk/src/tools/session.ts`: `beorn/main` adds 7 lines, `resourceInputs: ['workspace']` on `create_session`, in `1088714a0`.
  Several `beorn/fix/39713-*` branches carry the same lines.
  None of them changes `isolate_session`.
- `packages/sdk/src/tools/session.ts`: the draft `bots/20261028-0545-a-bot-session-has-a-front-and-backs` names the file.
- `packages/sdk/src/host/tooling.ts`: `beorn/main` changes 9 lines.
  `host/20261125-2148-a-default-agent-is-chosen` is active, and `host/20261128-2009-a-record-names-its-mcp-servers` is planned.
- `packages/sdk/src/host/sessionconfig.ts` and `packages/sdk/src/host/common.ts`: no branch and no open plan changes them.

## The change

- `isolate_session` takes a required `folders` array with VS Code's description, checks and refusals.
- The chat's main folder in `folders` moves the chat to a new worktree, as today.
- Other folders in `folders` get worktrees of their own after the turn ends, and folders of one checkout share one worktree.
- The session summary lists the worktrees made for chats that alone moved in `_meta['vscode.isolatedChatWorktrees']`.
- The session config offers `worktreeFolders`, `primary` or `all`, for a session not known to start with fewer than two folders.
- With worktree isolation and `all`, the first send makes a worktree for each other Git folder, and a folder that fails stays in place.

## Open points

- Not checked: the confirmation VS Code shows for the other folders, and whether ahpd's question can name them.
- Not checked: how ahpd's worktree cleanup counts a worktree made for a folder other than the session's first.
- Not checked: the limit of eight checkouts that `acc56cf876e8` names.
  No such limit was found at `9f04a0193e28`.
