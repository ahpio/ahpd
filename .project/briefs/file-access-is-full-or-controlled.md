---
title: File access is full or controlled
created: 2026-12-01
refs:
  - git://da2af9b01 - the commit of ahpd the facts were checked at
  - git://9f04a0193e28 - the commit of VS Code the facts were checked at
  - git://bace757a9 - beorn's fork serves files only under the declared session folders, with `fileResources({ roots })`
  - "[code://packages/sdk/src/resources/resources.ts#L9-L22](../../packages/sdk/src/resources/resources.ts#L9-L22) - the file store serves the whole disk, and says why"
  - "[code://packages/sdk/src/resources/resources.ts#L102-L111](../../packages/sdk/src/resources/resources.ts#L102-L111) - `allowed`, which refuses only a path that is not absolute"
  - "[code://packages/sdk/src/resources/resources.ts#L652-L656](../../packages/sdk/src/resources/resources.ts#L652-L656) - `fileResources()`, one store with no options"
  - "[code://packages/server/src/commands/run.ts#L1380](../../packages/server/src/commands/run.ts#L1380) - the daemon passes `fileResources()` to the host"
  - "[code://packages/sdk/src/host/resourcemethods.ts#L65-L82](../../packages/sdk/src/host/resourcemethods.ts#L65-L82) - `storeFor`, and `resourceList`, which hands the store the connection's principal"
  - "[code://packages/sdk/src/types/resources.ts#L143-L155](../../packages/sdk/src/types/resources.ts#L143-L155) - the store's `list`, `read` and `resolve`, which take no principal"
  - "[code://packages/sdk/src/host/gate.ts#L50-L61](../../packages/sdk/src/host/gate.ts#L50-L61) - the `file:` grant of each `resource*` command"
  - "[code://packages/sdk/src/access/users.ts#L36](../../packages/sdk/src/access/users.ts#L36) - the built-in `member` role holds `file:read` and `file:write`"
  - "[code://packages/sdk/src/types/users.ts#L290-L297](../../packages/sdk/src/types/users.ts#L290-L297) - a person's `memberships`, `team`, `team:*` or `team:project`, which grant nothing"
  - "[code://packages/sdk/src/types/users.ts#L449-L456](../../packages/sdk/src/types/users.ts#L449-L456) - the users file: roles, teams, projects and users"
  - "[code://packages/server/src/commands/options.ts#L640-L646](../../packages/server/src/commands/options.ts#L640-L646) - `paths`, the folders the host serves"
  - "[code://packages/server/src/commands/options.ts#L1524-L1538](../../packages/server/src/commands/options.ts#L1524-L1538) - with no `paths`, the folder the daemon starts in is served"
  - "[code://packages/server/src/commands/configure.ts#L539-L543](../../packages/server/src/commands/configure.ts#L539-L543) - `ahpd configure` asks which folders to serve"
  - "[code://docs/sdk/RESOURCES.md#L21](../../docs/sdk/RESOURCES.md#L21) - the docs say `file:` serves the whole filesystem"
  - "[code://.project/briefs/a-folder-is-trusted-per-person-or-team.md](a-folder-is-trusted-per-person-or-team.md) - the brief on folder trust per person or team"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/resourceProviders/fileSystemResources.ts#L21-L67 - VS Code's host reads and lists any file through its file service, with no root check
---

# File access is full or controlled

Softov wants a host to choose how much of the disk a connection reaches through the `resource*` commands.
Today every admitted connection reaches the whole disk, as VS Code's host does.
That fits one person on their own machine, and does not fit a host with people, teams and projects.
The goal is one setting with two values, `full` and `controlled`, with room for a third later.

## What others do

### beorn's fork

- `git://bace757a9`: the daemon serves files only under the folders that `paths` or `--path` declares.
  - The folder the daemon starts in grants nothing.
  - The roots are resolved with `realpath` at the start, and a missing root stops the start.
  - Each path is resolved through its symbolic links, and the result must be under a root. A write, a delete and a no-follow read check the final entry too.
  - A refusal is `-32009` with `@gate/ahpd-file-root: <operation>: <reason>`.
  - A read under roots opens with `O_NOFOLLOW`.
- The sdk's `fileResources({ roots })` takes the roots. An empty list refuses every file command, and no `roots` serves the whole disk.
- The rule is the same for every connection, root too. It is not per person.

### VS Code's agent host

- The file provider reads and lists any URI through VS Code's file service, with no root check ([`fileSystemResources.ts`](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/resourceProviders/fileSystemResources.ts#L21-L67)).
- VS Code's host has no people, so the person who connects owns the disk.

## What ahpd has today

### The file store

- The store's comment says it serves "all of it", as the reference host does. "The connection token is the boundary, not the served directories" ([`code://packages/sdk/src/resources/resources.ts#L9-L22`](../../packages/sdk/src/resources/resources.ts#L9-L22)).
- The same comment gives the reason. The window's folder dialog walks the disk with `resourceList`.
  A host that refused everything outside `--path` left that dialog able to pick nothing.
- `allowed` refuses only a path that is not absolute ([`code://packages/sdk/src/resources/resources.ts#L102-L111`](../../packages/sdk/src/resources/resources.ts#L102-L111)).
- `fileResources()` takes no options ([`code://packages/sdk/src/resources/resources.ts#L652-L656`](../../packages/sdk/src/resources/resources.ts#L652-L656)), and the daemon passes it to the host as it is ([`code://packages/server/src/commands/run.ts#L1380`](../../packages/server/src/commands/run.ts#L1380)).
- The docs say the same: "The whole filesystem this process can see" ([`code://docs/sdk/RESOURCES.md#L21`](../../docs/sdk/RESOURCES.md#L21)).

### Who may call it

- Each `resource*` command needs its own `file:` grant ([`code://packages/sdk/src/host/gate.ts#L50-L61`](../../packages/sdk/src/host/gate.ts#L50-L61)). The built-in `member` role holds `file:read` and `file:write` ([`code://packages/sdk/src/access/users.ts#L36`](../../packages/sdk/src/access/users.ts#L36)).
- A grant covers a command, not a folder. No grant names a path.
- `resourceList` hands the store the connection's principal ([`code://packages/sdk/src/host/resourcemethods.ts#L65-L82`](../../packages/sdk/src/host/resourcemethods.ts#L65-L82)). The file store's `list`, `read` and `resolve` take no principal ([`code://packages/sdk/src/types/resources.ts#L143-L155`](../../packages/sdk/src/types/resources.ts#L143-L155)).
- So the store cannot tell one person from another today.

### Folders, teams and projects

- `paths` is "A directory this host serves", and the first is the default for a client that names none ([`code://packages/server/src/commands/options.ts#L640-L646`](../../packages/server/src/commands/options.ts#L640-L646)).
- With no `paths`, the folder the daemon starts in is served ([`code://packages/server/src/commands/options.ts#L1524-L1538`](../../packages/server/src/commands/options.ts#L1524-L1538)).
- `ahpd configure` asks for each folder whether to serve it ([`code://packages/server/src/commands/configure.ts#L539-L543`](../../packages/server/src/commands/configure.ts#L539-L543)).
- The users file holds roles, teams, projects and users ([`code://packages/sdk/src/types/users.ts#L449-L456`](../../packages/sdk/src/types/users.ts#L449-L456)). A team and a project have an `id` and a `title`, and nothing else.
- A person's `memberships` are written `team`, `team:*` or `team:project` ([`code://packages/sdk/src/types/users.ts#L290-L297`](../../packages/sdk/src/types/users.ts#L290-L297)). The type says a membership "grants nothing and says no permission": it says what work may be charged to.
- No record of the users file names a folder.

### How this differs from folder trust

- [`a-folder-is-trusted-per-person-or-team.md`](a-folder-is-trusted-per-person-or-team.md) is about trust: whether a backend loads a folder's own settings, hooks and MCP servers.
- This brief is about access: whether a person's `resource*` command reaches a path at all.
- Both read the same people, teams and projects. A folder may be reachable and not trusted, and the other way round.

## Who writes

- No worktree of `/github/ahpd` has uncommitted changes to `resources.ts`, `resourcemethods.ts`, `types/resources.ts`, `types/users.ts`, `access/users.ts`, `configure.ts` or `RESOURCES.md`.
- No branch that is not merged into `origin/main` changes them.
- Plan `host/20261124-0923-the-small-wire-items-of-ahp-1-1-0` is `active` with an `implemented.md`, and changed `resources.ts` and `resourcemethods.ts` for a read of a byte range. A root check goes in front of that read too.
- Plan `plugin/20261130-2040-a-grant-follows-the-answer` is `planned` with an `implemented.md`, and reads `can` in `access/users.ts`. The folders of a person are a new field, not a grant, so the two do not meet.
- beorn's fork carries `git://bace757a9` in `resources.ts`, `resourcemethods.ts`, `types/resources.ts` and `run.ts`. A port is written again in ahpd from his code, so his next merge of ahpd meets the same lines.

## The change

Softov gave the design on 2026-12-01:

- A host setting says how much of the disk a connection reaches, with the values `full` and `controlled`. The setting has room for a third value later.
- `full`: every admitted connection reaches the whole disk, as today and as VS Code's host.
- `controlled`: root reaches the whole disk. A person reaches only the folders allowed for them.
- The users file declares the folders a person may reach (Softov, 2026-12-01):
  - `paths` lists the folders for everyone;
  - each role, team, project and user record takes a `folders` list.
- Roles carry folders too (Softov, 2026-12-01).
- A person's folders are the union of `paths` and the `folders` of their roles, their teams, their projects and their own user record.
- The default is `controlled`.
- On a host with no users file, every connection is trusted as today, so `controlled` changes nothing there (defaulted, 2026-12-01).
- `ahpd configure` asks for the value.
- The check resolves symbolic links and `..` before it compares a path with a folder, as `git://bace757a9` does.

## Questions for the plan

- The plan must ask Softov whether `controlled` also limits session folders, terminals and completions.
- The plan must ask Softov which folders a plugin principal reaches.
- The plan must ask Softov how an existing host with users is told after the upgrade, since the default becomes `controlled`.

## Open points

- Not checked: whether `createSession` or `createTerminal` refuses a working folder outside `paths` today.
- Not checked: which folders VS Code's folder dialog lists first, and so which parents a person must reach to pick an allowed folder.
- Not checked: which other commands read a path outside the `resource*` commands, such as `completions` and `vscode/measureWorktreeDiskUsage`.
