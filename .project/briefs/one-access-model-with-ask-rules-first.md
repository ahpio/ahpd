---
title: One access model, with ask rules first
created: 2026-12-01
refs:
  - git://da2af9b01 - the commit of ahpd the facts were checked at
  - git://9f04a0193e28 - the commit of VS Code the facts were checked at
  - "git://7bc3dbe29 - beorn's fork: `folder:` and `file:` rules beside a role's grants, held by realpath"
  - "git://3555afd4e - beorn's fork: a host tool declares its path inputs, and a bounded role's call is held to its rules"
  - "git://aa1ae6469 - beorn's fork: a relative declared path is refused, and a principal that does not answer is `broken`"
  - "git://1088714a0 - beorn's fork: `ahp_resource` and `create_session` declare their path inputs"
  - "git://d65ff4f0d - beorn's fork: `session:others` to subscribe to, fetch the turns of, or dispose another person's session"
  - "git://e234b6ab8 - beorn's fork: a session command that names no session is refused under `@gate/session-others`"
  - "git://0e696139c - beorn's fork: a host with no users file says at the start that it trusts every connection"
  - "git://5939fe76f - beorn's fork: a rule that does not resolve keeps the host up, refuses that role's file actions, and is named at the start"
  - "git://1d28c148c - beorn's fork: the person's `/mcp` door writes its decisions and keeps the tools' path inputs"
  - "git://f64c574c1 - beorn's fork: one access line format, an actor on every line, and `ahpd audit`"
  - "git://3170cd1e6 - beorn's fork: one actor record, with how each id was proven, and one line per turn"
  - "git://951a7280b - beorn's fork: a turn names an asker that a plugin proved"
  - "git://16f258dbe - beorn's fork: an `ask:` rule is a managed ask that Allow All and `autoApprove` cannot answer"
  - "[code://packages/sdk/src/access/users.ts#L30-L41](../../packages/sdk/src/access/users.ts#L30-L41) - the built-in roles: `admin`, `member`, `guest`"
  - "[code://packages/sdk/src/access/users.ts#L138-L150](../../packages/sdk/src/access/users.ts#L138-L150) - the `session` operations and their `read` and `write` groups"
  - "[code://packages/sdk/src/host/gate.ts#L50-L131](../../packages/sdk/src/host/gate.ts#L50-L131) - `NEEDS`: one grant per command, with no path and no owner"
  - "[code://packages/sdk/src/host/gate.ts#L325](../../packages/sdk/src/host/gate.ts#L325) - `channelRead`: a subscribe to a session needs `session:state`"
  - "[code://packages/sdk/src/host/admission.ts#L364-L393](../../packages/sdk/src/host/admission.ts#L364-L393) - `admit`, which reads grants and never a session's owner"
  - "[code://packages/sdk/src/host/sessionmethods.ts#L757-L778](../../packages/sdk/src/host/sessionmethods.ts#L757-L778) - `subscribe`, which checks only what an older VS Code window may see"
  - "[code://packages/sdk/src/host/routing.ts#L212-L225](../../packages/sdk/src/host/routing.ts#L212-L225) - `sessionVisible`: every other client sees every session"
  - "[code://packages/sdk/src/host/sessionmethods.ts#L1257-L1266](../../packages/sdk/src/host/sessionmethods.ts#L1257-L1266) - `listSessions` lists every row unless the caller asks for its own"
  - "[code://packages/sdk/src/host/sessionmethods.ts#L2090-L2094](../../packages/sdk/src/host/sessionmethods.ts#L2090-L2094) - `disposeSession` hands the principal to `removeSession`"
  - "[code://packages/sdk/src/host/lifecycle.ts#L776-L787](../../packages/sdk/src/host/lifecycle.ts#L776-L787) - `mayDispose`: only the owner or a holder of `session:*` disposes a session"
  - "[code://packages/sdk/src/host/permissions.ts#L159-L186](../../packages/sdk/src/host/permissions.ts#L159-L186) - `permissionRulesOf`: the session's and the host's `allow`, `deny` and `ask` lists"
  - "[code://packages/sdk/src/host/spawn.ts#L694-L716](../../packages/sdk/src/host/spawn.ts#L694-L716) - a managed ask sets `managedApprovalRequired`, and auto-approval is not asked"
  - "[code://packages/sdk/src/types/host.ts#L1054-L1064](../../packages/sdk/src/types/host.ts#L1054-L1064) - `managedSettingsPermissions`, the operator's rules for the whole host"
  - "[code://.project/briefs/file-access-is-full-or-controlled.md](file-access-is-full-or-controlled.md) - the brief on which folders a person's `resource*` commands reach"
  - "[code://.project/briefs/a-folder-is-trusted-per-person-or-team.md](a-folder-is-trusted-per-person-or-team.md) - the brief on folder trust per person or team"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/sessionPermissions.ts#L584-L613 - VS Code answers a managed ask with one-time options only
---

# One access model, with ask rules first

Softov wants one brief for the whole access model of a host with people.
The model says who may reach which folder and file, and who may read another person's session.
It also says which tool call must ask a person, and where each decision is written.
A grant in ahpd names a command and nothing else today, so `file:get` reaches every path, and `session:read` reaches every person's session.
He chose one brief for the whole model (Softov, 2026-12-01).
The ask rules and `session:others` are the first parts that a plan can take.

## What others do

### beorn's fork

beorn built the model in thirteen commits. The parts:

| Part | Commits | What it does |
|---|---|---|
| folder and file rules | `git://7bc3dbe29`, `git://5939fe76f` | A role names `folder:<path>` or `file:<path>` beside its grants. The rules bound the role's `file:` grants. |
| ask rules | `git://16f258dbe` | `ask:folder:<path>` or `ask:file:<path>` makes each action there a question for a person. |
| tool paths | `git://3555afd4e`, `git://aa1ae6469`, `git://1088714a0`, `git://1d28c148c` | A host tool names its inputs that hold a path. A bounded role's call is held to its rules. |
| another person's session | `git://d65ff4f0d`, `git://e234b6ab8` | `session:others` is needed to subscribe to, fetch the turns of, or dispose a session that is not yours. |
| the record | `git://f64c574c1`, `git://3170cd1e6`, `git://951a7280b` | One access line per decision, an actor on each line, one line per turn, and `ahpd audit` to read them. |
| no policy | `git://0e696139c` | A host with no users file says at the start that it trusts every connection. |

The folder and file rules:

- Containment is by realpath, never by the start of a string. A `..` or a symbolic link that leaves a folder is refused where it really resolves, and the refusal names the rule and the folder.
- A role that names no rule reaches everything its grants say.
- A rule that does not resolve keeps the host up. That role's file actions are refused, and the start names the rule once.
- Each refusal, and the allow of each write, is one access line in the host log.

The ask rules, from `git://16f258dbe`:

- An `ask:` rule still allows. It changes who answers.
- On the approval path, a path that the session owner's rules mark `ask:` is a managed ask.
  It offers Allow Once and Skip, and keeps no grant.
- The check runs before auto-approval, so a global Allow All and the session's `autoApprove` cannot answer it.
- An ask that a person wrote in their own `permissions` keeps today's meaning, Allow All included. A deny still wins over both.

`session:others`, from `git://d65ff4f0d` and `git://e234b6ab8`:

- `subscribe`, `fetchTurns` and `disposeSession` on a session that is not yours need `session:others`.
- No group grants it, only its own name or `session:*`. The built-in `admin` holds it, and `member` does not.
- A session owned by the host, `root:*`, and a session of an agent that a plugin registered, are exempt.
- A session whose owner record names a person who left, or that has no record, counts as another person's. Unknown never becomes open.
- A session command with no session is refused. The refusal carries `@gate/session-others` and names the owner's kind, never the owner.

`git://951a7280b` also proves an asker through one deployment's plugin. That part is the deployment's own.

### VS Code's agent host

- VS Code's host has no people, roles or grants, so it has no owner check on a session.
- A managed ask gets one-time options only, so a person cannot keep an approval for it ([`sessionPermissions.ts`](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/sessionPermissions.ts#L584-L613)).

## What ahpd has today

### Grants and roles

- A grant is a subject and an operation, one per command ([`code://packages/sdk/src/host/gate.ts#L50-L131`](../../packages/sdk/src/host/gate.ts#L50-L131)). No grant names a path or an owner.
- The built-in roles are `admin`, `member` and `guest` ([`code://packages/sdk/src/access/users.ts#L30-L41`](../../packages/sdk/src/access/users.ts#L30-L41)).
  `admin` holds `*:*`.
  `member` holds the `read` and `write` groups of files, sessions, terminals and more.
  `guest` holds `session:read` and `automation:read`.
- The `session` subject has `list` and `state` in `read`, and `dispose` among the rest in `write` ([`code://packages/sdk/src/access/users.ts#L138-L150`](../../packages/sdk/src/access/users.ts#L138-L150)).
- `admit` reads the grants of a command and never a session's owner ([`code://packages/sdk/src/host/admission.ts#L364-L393`](../../packages/sdk/src/host/admission.ts#L364-L393)).
- Which folders a person's `resource*` commands reach is the subject of [`file-access-is-full-or-controlled.md`](file-access-is-full-or-controlled.md).

### Another person's session

- A subscribe to a session needs `session:state` ([`code://packages/sdk/src/host/gate.ts#L325`](../../packages/sdk/src/host/gate.ts#L325)), and `fetchTurns` needs `chat:turns`. `session:read` covers both.
- `subscribe` refuses only a channel that an older VS Code window may not see ([`code://packages/sdk/src/host/sessionmethods.ts#L757-L778`](../../packages/sdk/src/host/sessionmethods.ts#L757-L778)). Every other client sees every session ([`code://packages/sdk/src/host/routing.ts#L212-L225`](../../packages/sdk/src/host/routing.ts#L212-L225)).
- So a `member` can subscribe to and fetch the turns of another person's session today.
- `listSessions` lists every row, unless the caller asks for its own rows with `_meta` `ahpd.owner` ([`code://packages/sdk/src/host/sessionmethods.ts#L1257-L1266`](../../packages/sdk/src/host/sessionmethods.ts#L1257-L1266)).
- `disposeSession` hands the principal to `removeSession` ([`code://packages/sdk/src/host/sessionmethods.ts#L2090-L2094`](../../packages/sdk/src/host/sessionmethods.ts#L2090-L2094)). `mayDispose` lets only the owner `user:<id>` or a holder of `session:*` dispose it ([`code://packages/sdk/src/host/lifecycle.ts#L776-L787`](../../packages/sdk/src/host/lifecycle.ts#L776-L787)).
- So a `member` cannot dispose another person's session today, and cannot dispose a session that a team owns either.

### Asks

- The session's and the host's `permissions` hold `allow`, `deny` and `ask` lists, read as VS Code's host reads them ([`code://packages/sdk/src/host/permissions.ts#L159-L186`](../../packages/sdk/src/host/permissions.ts#L159-L186)).
- The operator's `managedSettingsPermissions` hold rules for the whole host ([`code://packages/sdk/src/types/host.ts#L1054-L1064`](../../packages/sdk/src/types/host.ts#L1054-L1064)).
- A managed ask, from those rules, from the backend's mark, or from `eligibleForAutoApproval`, sets `managedApprovalRequired`, and auto-approval is not asked ([`code://packages/sdk/src/host/spawn.ts#L694-L716`](../../packages/sdk/src/host/spawn.ts#L694-L716)).
- So ahpd has a managed ask that Allow All cannot answer. Its rules are the operator's for every person, not a role's.

### The record

- No `access deny` or `access allow` line, no actor record and no `ahpd audit` command exist in `packages`.
- No host tool declares which of its inputs hold a path.

## Who writes

- No worktree of `/github/ahpd` has uncommitted changes to `access/users.ts`, `types/users.ts`, `admission.ts`, `gate.ts`, `permissions.ts`, `sessionmethods.ts`, `tools/server.ts`, `mcp.ts` or `USERS.md`.
- Branch `host/20261101-0329-maycxc-union` changes `sessionmethods.ts`, and `fork/host-124-shell-integration` changes `tools/server.ts`. The `maycxc` branches that change these files end on 2026-11-02. All are older than 0.16.
- Plan `host/20261128-2009-a-plugin-is-held-to-its-grants` is `active` with an `implemented.md`, and changed `admission.ts`, `gate.ts` and `USERS.md`. `session:others` keeps its exemption for a plugin's own agents.
- Plan `host/100-terminal-commands-approved-by-rule` is `active` and changes `gate.ts`. An `ask:` rule meets its rules on the approval path.
- beorn's fork carries the thirteen commits. A port is written again in ahpd from his code, so his next merge of ahpd meets the same lines.

## The change

The first two parts are the ones a plan takes first (Softov, 2026-12-01):

- An `ask:folder:<path>` or `ask:file:<path>` rule makes each tool call on that path a managed ask, as in `git://16f258dbe`. Allow All and the session's `autoApprove` cannot answer it.
- Ask rules live in the same five places as folders: everyone, roles, teams, projects and a person's own record (Softov, 2026-12-01).
  [`file-access-is-full-or-controlled.md`](file-access-is-full-or-controlled.md) says where the folders live.
- `session:others` is needed to subscribe to, fetch the turns of, or dispose a session that is not yours, as in `git://d65ff4f0d`. No group grants it.
- A member of a team counts as an owner of that team's sessions (Softov, 2026-12-01).
  So `session:others` applies only to the personal sessions of other people and to the sessions of other teams.

The other parts of the model:

- Folder and file rules on a role bound its `file:` grants, held by realpath. This part links [`file-access-is-full-or-controlled.md`](file-access-is-full-or-controlled.md), which says which folders a person reaches.
- A host tool declares its inputs that hold a path, and a bounded role's call is held to its rules.
- Each access decision is one line with its actor, and `ahpd audit` reads the lines back.
- A host with no users file says so at the start.

- The folder trust of [`a-folder-is-trusted-per-person-or-team.md`](a-folder-is-trusted-per-person-or-team.md) stays a separate question: trust decides whether a backend loads a folder's own settings, not whether a person reaches it.
- The part of `git://951a7280b` that one deployment's plugin proves is not taken.

## Questions for the plan

- The plan must ask Softov the order of the parts that come after the ask rules and `session:others`.
- The plan must ask Softov whether `listSessions` hides the sessions a person may not read.

## Open points

- Not checked: whether the start says that a host with no users file admits every connection with every grant.
- Not checked: which ahpd host tools take a path, besides the resource tool and `create_session`.
