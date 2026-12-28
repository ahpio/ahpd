---
title: A repository shows its changes and its graph
created: 2026-12-28
refs:
  - git://2c056a1fab2674bf2be7c44d32b878616289aba7 - the commit of this repository the facts were checked at
  - git://17046159c8df64609fd04a13edeac9a80a67df4f - the commit of ahpw the facts were checked at
  - "[code://packages/sdk/src/host/changesets.ts#L405-L424](../../packages/sdk/src/host/changesets.ts#L405-L424) - `changesetAt` finds a changeset's folder through the session that owns it"
  - "[code://packages/sdk/src/sessions/changes.ts#L617-L707](../../packages/sdk/src/sessions/changes.ts#L617-L707) - the `commit`, `discard`, `stage` and `unstage` operations"
  - "[code://packages/sdk/src/sessions/changes.ts#L2920-L2945](../../packages/sdk/src/sessions/changes.ts#L2920-L2945) - what the `uncommitted` scope offers, judged by the folder only"
  - "[code://packages/sdk/src/sessions/changes.ts#L2007](../../packages/sdk/src/sessions/changes.ts#L2007) - the one `push`, inside the pull request flow"
  - "[code://packages/sdk/src/sessions/changes.ts#L2082](../../packages/sdk/src/sessions/changes.ts#L2082) - the one `checkout`, behind the `checkout` operation"
  - "[code://packages/sdk/src/sessions/changes.ts#L3255-L3270](../../packages/sdk/src/sessions/changes.ts#L3255-L3270) - the watch on the git directory that refreshes a folder's changes"
  - "[code://packages/sdk/src/repo/git.ts#L84-L93](../../packages/sdk/src/repo/git.ts#L84-L93) - `projectOf` names a worktree's main repository"
  - "[code://packages/sdk/src/repo/worktrees.ts#L226](../../packages/sdk/src/repo/worktrees.ts#L226) - the worktrees of a repository, read from `git worktree list`"
  - "[code://packages/sdk/src/access/users.ts#L152-L180](../../packages/sdk/src/access/users.ts#L152-L180) - `OPERATIONS`, each subject with its operations and its read and write groups"
  - "[code://packages/sdk/src/types/connectors.ts#L80-L87](../../packages/sdk/src/types/connectors.ts#L80-L87) - `ConnectorOwner`: a connector is the host's, a team's or a person's, with its secrets in the vault under that owner"
  - "[code://packages/sdk/src/host/reach.ts#L31-L60](../../packages/sdk/src/host/reach.ts#L31-L60) - `bounded` and `reaches`: a person's folders bound what the person reaches"
  - "[code://packages/sdk/src/host/githubmcp.ts#L1-L10](../../packages/sdk/src/host/githubmcp.ts#L1-L10) - the GitHub MCP server carries no token; each backend's sign-in gives the person's"
  - "[code://packages/sdk/src/host/shellauth.ts#L1-L15](../../packages/sdk/src/host/shellauth.ts#L1-L15) - a password `git` asks for becomes a prompt on the chat that ran it"
  - "[code://.project/specs/people-roles-and-grants.md](../specs/people-roles-and-grants.md) - grants narrowed to rows of a list, teams and projects, and the typed owner of work"
  - file:///github/ahpw/src/resources/folders/added.ts - ahpw keeps a person's added folders in the browser's `localStorage`, per host
  - file:///github/ahpw/src/resources/changes/Explorer.tsx - the ahpw tree that draws a changeset and its operations
  - https://github.com/microsoft/vscode/blob/f5b2b95f/extensions/git/package.json#L3305 - `git.autoRepositoryDetection`, default `true`
  - https://github.com/microsoft/vscode/blob/f5b2b95f/extensions/git/package.json#L3719 - `git.detectWorktrees`
  - https://github.com/microsoft/vscode/blob/f5b2b95f/extensions/git/package.json#L3792 - `git.ignoredRepositories`, the paths a person leaves out
  - https://github.com/microsoft/vscode/blob/f5b2b95f/extensions/git/package.json#L4062 - `git.openRepositoryInParentFolders`, default `prompt`
  - https://github.com/microsoft/vscode/blob/f5b2b95f/extensions/git/src/historyProvider.ts#L227-L341 - the Graph reads refs, history items and the changes of one item
---

# A repository shows its changes and its graph

Softov wants ahpw to show git the way VS Code's Source Control view does, per repository and not per session.
The view has three sections: *Repositories*, *Changes* and *Graph*.
*Repositories* lists each repository with its branch, its ahead and behind counts, and whether it has changes.
*Changes* shows each repository's uncommitted files, with a commit box, stage, unstage and discard.
*Graph* shows the commits of one repository, with each commit's refs, author, message and changed files, and opens a file's diff.
The host serves this, in the server and the SDK, with no new plugin.

## What others do

VS Code's git extension finds repositories and draws them in one Source Control view.

| Setting | What it does | Default |
| --- | --- | --- |
| [`git.autoRepositoryDetection`](https://github.com/microsoft/vscode/blob/f5b2b95f/extensions/git/package.json#L3305) | Finds repositories under the open folders and the open files. | `true` |
| [`git.detectWorktrees`](https://github.com/microsoft/vscode/blob/f5b2b95f/extensions/git/package.json#L3719) | Lists a repository's worktrees as repositories. | `false` |
| [`git.ignoredRepositories`](https://github.com/microsoft/vscode/blob/f5b2b95f/extensions/git/package.json#L3792) | Paths that are never listed. | empty |
| [`git.openRepositoryInParentFolders`](https://github.com/microsoft/vscode/blob/f5b2b95f/extensions/git/package.json#L4062) | Asks before it opens a repository found above an open file. | `prompt` |

The Graph reads three things from a history provider ([`historyProvider.ts`](https://github.com/microsoft/vscode/blob/f5b2b95f/extensions/git/src/historyProvider.ts#L227-L341)).
These are the refs, a page of history items with their parents, and the changes of one item against its parent.
The client draws the lanes from the parents.

## What ahpd has today

- A changeset belongs to a session. Its URI is `<session>/changeset/<scope>`, and [`changesetAt`](../../packages/sdk/src/host/changesets.ts#L405-L424) finds the folder through that session.
- The `uncommitted` scope already offers [`commit`, `discard`, `stage` and `unstage`](../../packages/sdk/src/sessions/changes.ts#L617-L707). [What it offers](../../packages/sdk/src/sessions/changes.ts#L2920-L2945) depends on the folder only, not on the session.
- A folder's changes refresh from a [watch on its git directory](../../packages/sdk/src/sessions/changes.ts#L3255-L3270).
- The host runs [`push`](../../packages/sdk/src/sessions/changes.ts#L2007) only inside the pull request flow, and [`checkout`](../../packages/sdk/src/sessions/changes.ts#L2082) only behind the `checkout` operation.
- The host runs no `fetch` or `pull` for a person, and reads no commit history for a client.
- The host knows each session's folder and each session's worktree. [`projectOf`](../../packages/sdk/src/repo/git.ts#L84-L93) names a worktree's main repository.
- ahpw keeps a person's added folders in the browser's `localStorage` (`ahpw/src/resources/folders/added.ts`). The host does not know them.
- Grants are [`OPERATIONS`](../../packages/sdk/src/access/users.ts#L152-L180): each subject has operations, in a `read` group and a `write` group. No subject covers a repository.
- A grant can already be narrowed to rows of a plugin list, as `<subject>:<operation>:<pattern>`. Work already has a typed owner: `user:`, `team:`, `project:`, `root:` or `plugin:` ([people, roles and grants](../specs/people-roles-and-grants.md)).
- A connector already belongs to the host, a team or a person, with its secrets in the vault under that owner ([`ConnectorOwner`](../../packages/sdk/src/types/connectors.ts#L80-L87)).
- A person's folders already bound what the person reaches ([`reaches`](../../packages/sdk/src/host/reach.ts#L31-L60)). A person, a team, a project and a role each carry a `folders` list. Root, a plugin, a host with no users file, and `fileAccess: full` reach the whole disk.
- A password that `git` asks for becomes a prompt on the chat that ran it ([`shellauth.ts`](../../packages/sdk/src/host/shellauth.ts#L1-L15)). A repository command runs in no chat, so it has no place to ask.
- Git's credentials and GitHub's are two paths today. `git` on the host uses the host's own ssh keys and git config. The [GitHub MCP server](../../packages/sdk/src/host/githubmcp.ts#L1-L10) carries no token, and each backend's own sign-in gives it the person's token.

## Who writes

- `packages/sdk/src/sessions/changes.ts` and `packages/sdk/src/host/changesets.ts`: no open plan names them. No unmerged branch changes them at the checked commit.
- `packages/sdk/src/access/users.ts`: a new subject adds a key. It changes no existing subject.
- ahpw: the Source Control pane is new. The changes explorer is shared with the session's *Changes* view, so a change to it reaches both.
- The [repositories are resources](../ideas/repositories-are-resources.md) idea plans a `repository:` scheme for GitHub and GitLab. This change uses the same scheme for a local clone, so a forge repository joins the same list later.

## The change

### Which repositories are listed

- A repository belongs to a folder, not to a session. Sessions only make folders known.
- The host lists the git repositories of three sources: the folders a person added, the folders where sessions ran, and the worktrees of those repositories.
- Each source is a setting, on by default. A person can turn off worktrees, or the session folders, or name paths to leave out.
- A folder from none of the sources is not listed.
- ahpw keeps its added folders in the browser, so the host does not know them.
- ahpw asks the host for the repository at each added folder.
- The host answers with the repository when the folder holds one and the person reaches it. Otherwise it answers that there is none.
- When a person opens a file from a repository that is not listed, the client offers to add its folder.

### What the host serves

- A repository has a `repository:` URI of its own, the scheme the forge idea plans. A changeset can belong to that URI, as `<repository>/changeset/uncommitted`, so `stage`, `unstage`, `discard` and `commit` work with no session.
- A repository's state carries its branch, its upstream, its ahead and behind counts, and whether it is a worktree.
- The host reads a page of commits: hash, parents, refs, author, co-authors, date, subject, body, and file and line counts.
- A commit's files are the `compare/<parent>/<commit>` scope, which exists today.
- The host runs these commands on a repository: switch branch, create a branch, fetch, pull and push.
- The changes and the counts refresh from the watch on the git directory.

### Who can do it

- A new `repository` subject gates the view. Its `read` group lists repositories, their changes and their commits. Its `write` group stages, commits, switches, fetches, pulls and pushes.
- The subject names each command as its own operation, so a later change can split `write` without renaming anything.
- A person with `repository:read` sees every repository under the folders they reach. `reaches` already answers that, so access to a folder is access to its repositories.
- Root reaches every repository and may do everything.
- A grant does not narrow to single repositories in the first version. That can come later.
- The gate is not a security boundary: an agent on the host can run `git` itself. It controls what a person does through the host.

### Whose credentials and whose name

- Fetch, pull and push use the credentials of the person who acts, where that person has some. Otherwise they use the host's credentials.
- A commit carries the name of the same owner: the person's when the person's credentials are used, the host's otherwise.
- The first version uses the host's credentials and the host's name. A setting turns on the person's own when that exists.
- How a person's credentials are kept is open, as *Open points* says.

### Machines

- A setting says whether repositories inside machines are listed. It is off by default.
- Each repository carries its own operations, so a repository in a machine may offer fewer actions than one on the host.

### ahpw

- A Source Control pane has *Repositories*, *Changes* and *Graph*.
- *Changes* draws each repository with the changes explorer ahpw already has, and a commit box.
- *Graph* draws the lanes from each commit's parents, opens a commit's files, and opens a file's diff in the diff editor.
- A branch picker lists local and remote branches, and creates a branch.

### Later

Stash, merge, rebase, tags, blame, amend, and a finer split of `write` come later, or within this work where they are small.

## Open points

1. Whether the host keeps a person's added folders later, in place of ahpw asking for each one.
2. How a person's git credentials are kept. Git and the GitHub MCP server authenticate apart today. One git connector per person could serve both. Another way is to make `mcpServers` connectors, so the MCP sign-in lives in the vault too. Softov has not chosen, and this may be a brief of its own.
3. How a person's credentials reach `git` with no chat to prompt on. A credential helper could read the vault, as VS Code's clone does. Or the token could go in the command's environment.
4. What a commit uses when it falls back to the host: the host's git config, or a name the host configuration sets. A session commit today uses the repository's config.
5. How the changes of a repository inside a machine reach the host, and which operations it offers. The [machine never holds the git token](a-machine-never-holds-the-git-token.md) brief binds a push from there.
