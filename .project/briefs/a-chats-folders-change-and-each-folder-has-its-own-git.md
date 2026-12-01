---
title: A chat's folders change, and each folder has its own Git
created: 2026-12-01
refs:
  - git://da2af9b01 - the commit of ahpd the facts were checked at, origin/main after 0.16.0
  - git://9f04a0193e28 - the commit of VS Code main the reference facts were checked at
  - git://661626d0e72f - VS Code's 1.148.0 tag, checked for what a 1.148 window sends and reads
  - git://d7885d3da4a3 - VS Code accepts a client's chat folder actions, tells the agent the folder list, and adds `vscode/detachSessionsFromWorkspace`
  - git://f3fe4d477bb2 - VS Code tracks the Git state of each folder and finds the repositories in it
  - git://5df8174c8510 - VS Code lists every repository's changes, with `vscode.changesetFolderFailures`
  - git://db2dbefa9dbf - VS Code lists the files changed inside a submodule
  - git://aa8b6108589a - VS Code runs Agent Merge per repository
  - git://dcbea54e48f9 - VS Code's `create_session` gives a nested chat its own folder, also from a quick chat
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L13453-L13460 - a client's chat folder action, run as one step and followed by `session/chatUpdated`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L13508-L13525 - the session folder actions, now also from the Agents window for any session with a workspace
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L13560-L13616 - the catalog lock, then the folder lock, and the checks on a chat's folders
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L17810-L17814 - the clients that may change folders, an Editor Window and the Agents window
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/chatContributions/workingDirectoriesContext/workingDirectoriesContextContribution.ts#L45-L200 - the `<working_directories>` instruction and when it is sent
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/agentHostExtensionProtocol.ts#L310-L316 - the params of `vscode/detachSessionsFromWorkspace`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L2629-L2660 - the detach, its catalog pass and its partial failure
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentSessionRepositoriesMeta.ts#L6-L46 - `vscode.sessionRepositories`, the repositories of each folder
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentSessionNonRepositoryFoldersMeta.ts#L6-L30 - `vscode.nonRepositoryFolders`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostGitStateService.ts#L876-L890 - how the host finds a folder's repositories, one level deep and bounded
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentChangesetFolderFailuresMeta.ts#L6-L50 - `vscode.changesetFolderFailures`, by changeset URI
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/sessionServerTools.ts#L918-L933 - `create_session` with `currentSession` and a `workspace`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/sessions/providers/agentHost/browser/baseAgentHostSessionsProvider.ts#L931-L941 - `supportsChatFolders` and `servesFolderScopes`, set per provider in code
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/sessions/providers/agentHost/browser/localAgentHostSessionsProvider.ts#L401-L402 - only the local provider sets the two flags
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/sessions/providers/agentHost/browser/baseAgentHostSessionsProvider.ts#L9221-L9235 - the window calls the detach method on each host, remote hosts too
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/sessions/providers/agentHost/browser/agentHostSessionFolders.ts#L69-L147 - the window reads each folder's Git state, the repositories and the failures from any host
  - "[code://packages/sdk/src/host/actions.ts#L203-L217](../../packages/sdk/src/host/actions.ts#L203-L217) - the two chat folder actions, refused"
  - "[code://packages/sdk/src/host/chatactions.ts#L1214-L1293](../../packages/sdk/src/host/chatactions.ts#L1214-L1293) - the session folder actions, from an Editor Window, in a session of one chat"
  - "[code://packages/sdk/src/host/gate.ts#L210-L236](../../packages/sdk/src/host/gate.ts#L210-L236) - `session:folders` and `chat:folders`"
  - "[code://packages/sdk/src/host/root.ts#L370-L372](../../packages/sdk/src/host/root.ts#L370-L372) - `multipleWorkingDirectories` with `immutablePrimary` and `primaryReplacement`"
  - "[code://packages/sdk/src/host/tooling.ts#L3152-L3161](../../packages/sdk/src/host/tooling.ts#L3152-L3161) - `turnInstructions`, what each turn is told"
  - "[code://packages/agent-claude/src/session/query.ts#L517](../../packages/agent-claude/src/session/query.ts#L517) - the extra folders, as the SDK's `additionalDirectories`"
  - "[code://packages/sdk/src/sessions/remotesession.ts#L37-L38](../../packages/sdk/src/sessions/remotesession.ts#L37-L38) - `MULTI_ROOT_META`, the multi-root record"
  - "[code://packages/sdk/src/host/facts.ts#L159-L199](../../packages/sdk/src/host/facts.ts#L159-L199) - the Git state ahpd publishes, and the scope of each other chat"
  - "[code://packages/sdk/src/host/facts.ts#L475-L496](../../packages/sdk/src/host/facts.ts#L475-L496) - the multi-root record in a session's `_meta`"
  - "[code://packages/sdk/src/host/changesets.ts#L88-L92](../../packages/sdk/src/host/changesets.ts#L88-L92) - `dirOf`, the first folder only"
  - "[code://packages/sdk/src/sessions/changes.ts#L917](../../packages/sdk/src/sessions/changes.ts#L917) - `git status` of one folder, which names a changed submodule as one row"
  - "[code://packages/sdk/src/host/agentmerge.ts#L459-L491](../../packages/sdk/src/host/agentmerge.ts#L459-L491) - one Agent Merge watch per chat, on the chat's first folder"
  - "[code://packages/sdk/src/tools/session.ts#L975-L978](../../packages/sdk/src/tools/session.ts#L975-L978) - `create_session` refuses `workspace` and `worktree` with `currentSession`"
  - "[code://packages/sdk/src/types/host.ts#L1946-L1955](../../packages/sdk/src/types/host.ts#L1946-L1955) - the tools' `createChat`, which takes no workspace"
  - "[code://packages/sdk/src/host/chatworkspace.ts#L82-L136](../../packages/sdk/src/host/chatworkspace.ts#L82-L136) - a chat's own workspace on `createChat`, and the refusal of a scratch folder"
  - "[code://.project/plans/host/20261121-2250-a-new-chat-gets-a-workspace-of-its-own/implemented.md](../plans/host/20261121-2250-a-new-chat-gets-a-workspace-of-its-own/implemented.md) - a chat with a folder of its own, built"
  - "[code://.project/briefs/artifact-integrations.md](artifact-integrations.md) - the brief that moves Agent Merge into artifact integrations"
---

# A chat's folders change, and each folder has its own Git

VS Code's host now lets one chat work in several folders of its session.
A client adds a folder to a chat and removes it, and the agent is told the folder list.
Each folder, and each repository found in it, has its own Git state, its own changes and its own Agent Merge.
ahpd refuses the chat folder actions and keeps one Git state per session.
The goal is VS Code's behaviour on ahpd, for parity and for ahpw.
A VS Code window uses only part of it against ahpd.
The window turns chat folders and folder scopes on for its own local host only, by a flag in code.

## What others do

All facts are VS Code's at `9f04a0193e28`. This brief is too large for one plan; *The change* says where it splits.

### A chat's folders

- The host no longer refuses `chat/workingDirectorySet` and `chat/workingDirectoryRemoved` from a client.
- An added folder must already be a folder of the session. A client adds it there first, with `session/workingDirectorySet`.
- A chat's primary folder, where its agent runs, is never removed. A chat keeps at least one folder.
- A chat that inherits the session's folders gets them as its own first, then the change applies.
- The chat's folders are persisted, and the host dispatches `session/chatUpdated` with them.
- A client's folder change runs under the chat catalog lock, then the folder lock, as one step with the host's own folder changes.
- The session folder actions now come from an Editor Window or the Agents window. From the Agents window they apply to any session that has a workspace, with several chats or a worktree too.
- The window offers "Folder..." only when `supportsChatFolders` is set for the provider. Only the local provider sets it, so no window sends the chat actions to ahpd.
- The 1.148.0 tag still refuses the two actions and has no flag.

### The folder list the agent reads

- Each chat with more than one folder sends its agent a `<working_directories>` instruction with its turn.
- The primary folder comes first, then each other folder, each with its Git repository root and GitHub repository, or "Not a Git repository."
- Paths are JSON-quoted, with `<` and `>` escaped, so a folder name cannot end the block.
- The list goes with the first turn, again after the folders change, and again after the chat is truncated.
- A list counts as told only once its turn reached the agent. A chat that only ever had one folder gets nothing.
- At most four repository roots are resolved at a time.

### Detaching sessions from a removed workspace

- `vscode/detachSessionsFromWorkspace {workspaceFiles}` answers `{sessions}`. It removes `_meta.multiRoot` from every session, loaded or stored, that records one of the files.
- The sessions keep their folders. Workspace files are compared as the file system compares paths.
- A session that fails keeps its record. The call detaches the others, then rejects.
- Relayed connections are refused. A host without the method answers method-not-found, which the window reads as no session detached.
- The window calls it on each host when a person removes a workspace, remote hosts too. The 1.148.0 tag does not have it.

### Git per folder and per repository

- Every folder after the first gets its own Git state, GitHub repository and pull request, under its folder scope.
- A folder that is not a repository is listed in `vscode.nonRepositoryFolders`, by folder key.
- A folder that is not in a repository is looked into one level deep. The repositories found are listed in `vscode.sessionRepositories` with `kind: 'nested'`, each with its own Git state.
- Uncommitted, Branch and turn changesets of such a session list the changes of every repository: at most 16, with five Git diffs at a time.
- A repository that fails is left out and named in `vscode.changesetFolderFailures`, keyed by changeset URI. Only when all fail is the changeset failed.
- A changed submodule lists the files changed inside it, not one `lib +0 -0` row. Its baselines, discards and fingerprint use the submodule.
- Agent Merge runs per folder scope, with its own Git state, lookup and watch. A repair runs in the chat that turned it on, else the default chat, else the first chat on the folder.
- The window reads each folder's Git state, the repositories and the failures from any host. It asks for a folder's own changeset scope only when `servesFolderScopes` is set, which only the local provider sets.
- The 1.148.0 tag has none of the three keys.

### A nested chat with its own folder

- `create_session` with `relationship: "currentSession"` and a `workspace` adds the folder to the session and gives it to the new chat only.
- This works where the agent has `multipleWorkingDirectories`, also from a workspace-less quick chat.
- The folder must be a plain absolute file URI, with no query or fragment, and not a chat's scratch folder.
- This is a host tool, so it works from any client. The 1.148.0 tag has it.

## What ahpd has today

- [`code://packages/sdk/src/host/actions.ts#L203-L217`](../../packages/sdk/src/host/actions.ts#L203-L217) refuses both chat folder actions with `Unsupported action`, citing VS Code `6b68d3fe7dd`.
- [`code://packages/sdk/src/host/chatactions.ts#L1214-L1293`](../../packages/sdk/src/host/chatactions.ts#L1214-L1293) serves the session folder actions from a `vscode-editor-window` client only. The session must have a multi-root record and one chat, and no worktree.
- The gate already names `chat:folders` for both chat actions ([`code://packages/sdk/src/host/gate.ts#L210-L236`](../../packages/sdk/src/host/gate.ts#L210-L236)).
- An agent with `multipleDirectories` advertises `multipleWorkingDirectories` with `immutablePrimary` and `primaryReplacement` ([`code://packages/sdk/src/host/root.ts#L370-L372`](../../packages/sdk/src/host/root.ts#L370-L372)).
- Claude gets the extra folders as the SDK's `additionalDirectories` ([`code://packages/agent-claude/src/session/query.ts#L517`](../../packages/agent-claude/src/session/query.ts#L517)). No file in `packages/` writes `working_directories`.
- [`code://packages/sdk/src/host/tooling.ts#L3152-L3161`](../../packages/sdk/src/host/tooling.ts#L3152-L3161) is the place a turn's instructions are made, per session.
- ahpd keeps the multi-root record under `_meta.multiRoot` ([`code://packages/sdk/src/sessions/remotesession.ts#L37-L38`](../../packages/sdk/src/sessions/remotesession.ts#L37-L38), [`code://packages/sdk/src/host/facts.ts#L475-L496`](../../packages/sdk/src/host/facts.ts#L475-L496)). It has no detach method.
- [`code://packages/sdk/src/host/changesets.ts#L88-L92`](../../packages/sdk/src/host/changesets.ts#L88-L92) reads the first folder only, and the changesets, the Git facts and the pull requests are of that folder.
- [`code://packages/sdk/src/host/facts.ts#L159-L199`](../../packages/sdk/src/host/facts.ts#L159-L199) publishes `gitData` for each chat that is not the default. Each entry holds the session folder's Git state, not the chat folder's.
- No file in `packages/` names `sessionRepositories`, `nonRepositoryFolders` or `changesetFolderFailures`.
- The changes are read with `git status` of one folder ([`code://packages/sdk/src/sessions/changes.ts#L917`](../../packages/sdk/src/sessions/changes.ts#L917)), with no recursion into a submodule.
- Agent Merge keeps one watch per chat, on the chat's first folder ([`code://packages/sdk/src/host/agentmerge.ts#L459-L491`](../../packages/sdk/src/host/agentmerge.ts#L459-L491)). It does not read the `agentMerge.folders` session config.
- `create_session` refuses `workspace` and `worktree` with `currentSession` ([`code://packages/sdk/src/tools/session.ts#L975-L978`](../../packages/sdk/src/tools/session.ts#L975-L978)), and the tools' `createChat` takes no workspace.
- A client can already give a new chat a folder of its own, through `createChat` with `vscode.chatWorkspace`, which refuses a scratch folder ([`code://packages/sdk/src/host/chatworkspace.ts#L82-L136`](../../packages/sdk/src/host/chatworkspace.ts#L82-L136)).

## Who writes

- The fork's `beorn/main` changes `actions.ts`, `chatactions.ts`, `gate.ts`, `changesets.ts`, `changes.ts` and `tools/session.ts`. Its own commits that ahpd does not have are among them:
  - `1088714a0` puts `create_session` under the file rules.
  - `d65ff4f0d` asks `session:others` to read another person's session.
  - `d17130bbf` removes the per-turn Git checkpoint capture in `changes.ts`.
  - `535303cf5` holds a session's baseline as a tree with no ref.
- Plan `host/20261124-0942-a-changeset-file-says-it-is-being-edited` is built and waits for review. It changes `changes.ts`.
- The brief `artifact-integrations.md` moves Agent Merge into artifact integrations. It changes `agentmerge.ts`.
- The brief *The host says whether folder keys ignore case* publishes a key beside these keys in `facts.ts`, and goes first.
- The brief *isolate_session takes the folders it moves* changes `tools/session.ts` and gives a chat's other folders worktrees. It is written beside this one.
- The brief *Agent Merge counts the checks that matter* changes `agentmerge.ts`, and goes before Agent Merge per repository.
- No worktree of ahpd at `da2af9b01` changes these files.

## The change

The change is several plans, one per item.
The order is chat folders, the folder list, the detach, Git per folder, changesets per repository, then Agent Merge.
Submodules and the nested chat can go at any point.

- **Chat folders.** ahpd accepts `chat/workingDirectorySet` and `chat/workingDirectoryRemoved` for a folder the session has, with VS Code's checks, behind `chat:folders` and the per-session ownership check.
  - A chat's folders are kept with the chat, and `session/chatUpdated` says them.
  - The chat's backend starts again in its new folders at its next turn, as the session action does now.
  - No VS Code window sends the chat actions to ahpd. This is parity and ahpw work.
- **The folder list.** Each chat with more than one folder tells its agent `<working_directories>` in VS Code's words, through the turn's instructions.
  - It is sent on the first turn, after a folder change, and after a truncation.
  - This is host behaviour, so it works with any client.
- **The detach.** ahpd serves `vscode/detachSessionsFromWorkspace` on direct connections, behind the grant for session edits.
  - It removes `_meta.multiRoot` from loaded and stored sessions and answers the sessions it detached.
  - A window from VS Code main calls it on ahpd. A 1.148 window does not.
- **Git per folder.** Every folder after the first has its own Git state under its folder scope.
  - ahpd publishes `vscode.nonRepositoryFolders` and `vscode.sessionRepositories`, and looks one level into a folder that is not a repository.
  - A window from VS Code main reads them from ahpd. A 1.148 window does not.
- **Changesets per repository.** The Uncommitted, Branch and turn changesets of a session of several folders list every repository's changes, with VS Code's bounds.
  - A repository that fails is named in `vscode.changesetFolderFailures`.
  - A window shows the merged list and the failures from ahpd. It does not ask ahpd for a folder's own scope.
- **Submodules.** The changesets list the files changed inside a changed submodule, and discard and baselines use the submodule. Any client sees it.
- **Agent Merge per repository.** Each folder scope can run Agent Merge on its own pull request, after the two Git items.
  - Artifact integrations carry Agent Merge, and the check fix goes first (Softov, 2026-11-30).
- **A nested chat with its own folder.** `create_session` with `currentSession` takes a `workspace` where the agent has `multipleDirectories`.
  - The new chat gets the folder through the chat workspace path that `createChat` already has.
  - The folder must be a plain absolute file URI and not a scratch folder.
  - This is a host tool, so it works with any client.

## Questions for the plan

- The plan must ask Softov whether ahpd accepts session folder actions from a `vscode-agents-window` client for any session with a workspace.

## Open points

- Not checked: whether a VS Code window sends `agentMerge.folders` for a folder of a remote host's session.
- Not checked: what the Claude CLI already tells the model about `additionalDirectories`, beside a `<working_directories>` block.
- Not checked: whether an ACP agent takes a new folder after it started, or needs a restart as Claude does.
- Not checked: how the fork's `1088714a0` file rules apply to a `workspace` on `create_session` with `currentSession`.
