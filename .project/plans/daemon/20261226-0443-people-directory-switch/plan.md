---
title: The people directory switch
domain: daemon
status: built
priority: medium
created: 2026-12-26
revalidated: 2026-12-26
requires:
  - plans/daemon/20261226-0556-unified-config-write/plan.md
  - plans/daemon/20261226-0842-mask-url-userinfo/plan.md
refs:
  - "[code://packages/server/src/config.ts#L1120-L1235](../../../../packages/server/src/config.ts#L1120-L1235) - config loading, path anchoring, and RENAMED_KEYS handling"
  - "[code://packages/server/src/commands/options.ts#L1460-L1505](../../../../packages/server/src/commands/options.ts#L1460-L1505) - configSchema, checkConfig, and CLI flag resolution"
  - "[code://packages/server/src/rootconfig.ts#L50-L245](../../../../packages/server/src/rootconfig.ts#L50-L245) - CONFIG_KEY_CLASS, PEOPLE_OFF_NOTE, and servedDaemonValues"
  - "[code://packages/server/src/rootconfig.ts#L630-L790](../../../../packages/server/src/rootconfig.ts#L630-L790) - writeDaemonConfig shared writer and remote users-off warning"
  - "[code://packages/server/src/commands/configure.ts#L575-L665](../../../../packages/server/src/commands/configure.ts#L575-L665) - interactive first-run setup for people, fileAccess, and policies"
  - "[code://packages/server/src/commands/user.ts#L50-L95](../../../../packages/server/src/commands/user.ts#L50-L95) - people() directory resolution shared by user, teams, and token"
  - "[code://packages/server/src/commands/nodes.ts#L65-L105](../../../../packages/server/src/commands/nodes.ts#L65-L105) - nodes file resolution beside the users file"
  - "[code://packages/server/src/commands/run.ts#L455-L555](../../../../packages/server/src/commands/run.ts#L455-L555) - users port creation and credential checks"
  - "[code://packages/server/src/commands/run.ts#L2555-L2630](../../../../packages/server/src/commands/run.ts#L2555-L2630) - startup announcement lines"
  - "[code://packages/server/src/daemon.ts#L45-L95](../../../../packages/server/src/daemon.ts#L45-L95) - Running daemon record shape"
  - "[code://packages/server/src/commands/status.ts](../../../../packages/server/src/commands/status.ts) - daemon status printing and JSON output"
  - "[code://packages/server/src/doctor.ts#L220-L250](../../../../packages/server/src/doctor.ts#L220-L250) - Config check surfacing loadConfig warnings"
  - "[code://packages/sdk/src/types/users.ts#L580-L635](../../../../packages/sdk/src/types/users.ts#L580-L635) - Users port interface"
  - "[code://packages/sdk/src/access/users.ts#L2035-L2055](../../../../packages/sdk/src/access/users.ts#L2035-L2055) - fileUsers list implementation"
  - "[code://packages/sdk/src/host/root.ts#L960-L1035](../../../../packages/sdk/src/host/root.ts#L960-L1035) - root state _meta advertised to clients including ahpw"
---

## Goal

Replace the implicit `"users": "<path>"` presence check with an explicit `"people": { "enabled": boolean, "file"?: string }` switch in `config.json`.
Keep legacy `"users": "<path>"` as a deprecated alias with an `ahpd doctor` rewrite hint, wired cleanly into the unified configuration writer from PR #815.
Default first-run `ahpd configure` to managing people, report an empty directory clearly on start and `ahpd status`, and expose `ahpd.people` in root state `_meta`.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `grep -n "RENAMED_KEYS\|oldNameOf" packages/server/src/config.ts packages/server/src/rootconfig.ts` - confirmed `http` -> `httpApi` omits `http` from `configSchema.properties` and normalizes on read/write.
- `grep -rn "people(" packages/server/src/commands/` - confirmed `user`, `teams`, and `token` share `people()` in `user.ts`, while `nodes.ts` resolves `users` separately.
  No standalone `delegation` CLI exists; `run.ts` serves delegation host methods whenever `users` exists.
- `grep -rn "NO_ACCESS_POLICY" packages/ docs/` - confirmed `NO_ACCESS_POLICY` is pinned by `server-cli-start.test.ts` and `docs/server/USERS.md`.
- Inspected `packages/sdk/src/host/root.ts` (`metaFor`) and `packages/sdk/src/access/users.ts` (`fileUsers`) - confirmed `metaFor` is synchronous while `Users.list()` is async, and `fileUsers` already reads `users.json` synchronously via `read()`.

### Runtime path

```
config.json (people / deprecated users) + CLI flag (--users)
  -> config.ts normalizes people (default file: users.json beside config), refuses both set, warns on users
  -> options.ts resolves Options.users (CLI --users overrides people.file and turns people on)
  -> rootconfig.ts classifies people as root-only, warns PEOPLE_OFF_NOTE on any remote on->off transition
  -> run.ts builds fileUsers, nodes, people channels, delegation methods, and empty-directory startup notice
  -> status.ts and SDK root metaFor report live empty status (gated on root or user:read where remote)
```

### Gaps

- `config.ts` and `options.ts` have no `people` schema key, no default `users.json` resolution beside the config file, and no simultaneous `users` + `people` refusal.
- `rootconfig.ts` classifies `users` as `root-only` and emits `PEOPLE_OFF_NOTE` only on `users` unset.
  It has no `people` key, no `people.enabled: false` warning, and no legacy `users` write cleanup.
- `configure.ts` only enables people when an operator adds a person, never asking "Manage people on this host?" separately or rewriting legacy `users` on Enter.
- `user.ts` and `nodes.ts` tell operators to set `"users"` rather than `"people": { "enabled": true }`.
- `run.ts`, `daemon.ts`, and `status.ts` do not report "people on, no one added yet" on start or live in `ahpd status`.
- `Users` has no synchronous empty check, and `sdk/src/host/root.ts` (`metaFor`) does not advertise `ahpd.people: { enabled, empty? }`.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Config shape is `"people": { "enabled": true, "file": "./users.json" }`, `file` defaults to `users.json` beside config, absent or `enabled: false` is off | Softov, 2026-12-25, chose `"people": { "enabled", "file" }` over `users: true \| <path>` and flat `usersEnabled` | 01 |
| Legacy `"users": "<path>"` stays enabled as a deprecated alias for `people.file` with `enabled: true`, and `ahpd doctor` suggests rewriting it | Softov, 2026-12-25, chose "deprecated alias with doctor rewrite hint" over ignoring old `users` | 01 |
| First `ahpd configure` asks "Manage people on this host?" defaulting to yes, separately from adding a person | Softov, 2026-12-25, chose "ask with yes default separately from adding a person" over Enter=off and always on | 02 |
| Missing users file starts with nobody so only root connects; start and `ahpd status` say people are on with nobody added yet | Softov, 2026-12-25, chose "start empty with root only and clear notice" over creating an empty file | 02 |
| `ahpd user add` with people off refuses and names the exact config key to turn people on | Softov, 2026-12-25, chose "refuse and name the exact key" over turning people on automatically | 02 |
| `people` is classified `root-only` in `CONFIG_KEY_CLASS` (deployment token, local CLI, file only) and warns `PEOPLE_OFF_NOTE` on remote disable | Softov, 2026-12-26, chose "root-only via unified writer with lockout warning" over file-only or HTTP-only patch | 01, 03 |
| `--users <file>` turns people on for that run and overrides `people.file`, even when the config says off | Softov, 2026-12-26, chose "1A: --users enables people and overrides file" over adding --people flags | 01 |
| Setting both `users` and `people` in config is refused at load, naming the files as `RENAMED_KEYS` does | Softov, 2026-12-26, chose "2A: refuse both set at load" over letting people win with a warning | 01 |
| Root state `_meta` adds `ahpd.people: { enabled, empty? }` with `empty` shown only to root or `user:read` holders | Softov, 2026-12-26, chose "3A: ahpd.people in root _meta" over adding no new metadata | 03 |
| Re-running `ahpd configure` rewrites legacy `users` into `people` and removes `users`, even on Enter | Softov, 2026-12-26, chose "5A: rewrite users into people on configure" over keeping users on Enter | 02 |
| `user`, `team`, `token`, `delegation`, and `node` share one helper refusing with `"people": { "enabled": true }` when people are off | Softov, 2026-12-26, chose "6A: shared refusal across all people CLIs" over updating only user add | 02 |
| `people` is the only key in `configSchema` and `CONFIG_KEY_CLASS` (`root-only`); legacy `users` reads as `people`, writing `people` deletes `users`, direct writes to `users` are refused naming `people`, and `--users` stays | Softov, 2026-12-26, chose "1A: canonical people only in schema and CONFIG_KEY_CLASS" over 1B | 01, 03 |
| `ahpd configure` defaults "Manage people on this host?" to `yes` only when no `config.json` exists yet, and to `no` on an existing file with neither `users` nor `people` | Softov, 2026-12-26, chose "2A: default no on existing files without users or people" over 2B | 02 |
| `empty` on HTTP `GET /status` is shown only to root or `user:read` holders (matching `_meta['ahpd.people']`), while local `ahpd status` always shows it | Softov, 2026-12-26, chose "3A: gate empty on root or user:read on GET /status" over 3B | 02 |
| Refuse `withoutConnectionToken` together with `people.enabled: true` (or `--users`) at startup (`secret()`), in `checkConfig`, and in the shared writer across CLI, HTTP, and WS | Softov, 2026-12-26, chose "A: refuse withoutConnectionToken with people enabled or --users" over B and C | 01, 03 |

## Proposed architecture

- **Data flow** - `config.ts` adds `PeopleSetting` (`{ enabled: boolean; file?: string }`) and anchors `people.file` beside the config file (default `users.json`).
  It refuses simultaneous `users` and `people` naming both files, and normalizes legacy `users` into `people` with a `doctor` warning.
  `options.ts` derives `Options.users` from CLI `--users` (which always enables people and overrides `people.file`) or `people.enabled === true`.
- **Event flow** - `rootconfig.ts` classifies `people` as `root-only` in `CONFIG_KEY_CLASS` and puts `PEOPLE_OFF_NOTE` on `people` and `people.enabled` schema descriptions.
  Writing `people` removes legacy `users` from `config.json`, and any remote on-to-off transition (`people.enabled: false`, `people: null`, or unsetting `users`) emits `PEOPLE_OFF_NOTE`.
- **State flow** - Turning people on enables per-user sign-in, grant gates, `controlled` file access, per-person session ownership, people channels, and delegation methods.
  With people off, the deployment token connects as root and every other connection receives `401 A connection token is required` unless `withoutConnectionToken` is set.
  `Users` gains optional synchronous `empty?(): boolean` (implemented on `fileUsers`), letting `metaFor` publish live `ahpd.people: { enabled, empty? }` with `empty` shown only to root or `user:read` holders.
  `Running` in `daemon.ts` records `usersFile` so detached `ahpd status` reads live user count without restarting the daemon.
- **Layer responsibilities** - `packages/server`: schema, deprecation alias, `doctor`, `rootconfig.ts`, `configure.ts`, shared CLI helper, startup notice, `status.ts`, docs, and tests.
  `packages/sdk`: `Users.empty?()` and `metaFor` `'ahpd.people'`.
- **Source-of-truth files** - [`code://packages/server/src/config.ts`](../../../../packages/server/src/config.ts), [`code://packages/server/src/rootconfig.ts`](../../../../packages/server/src/rootconfig.ts), [`code://packages/server/src/commands/configure.ts`](../../../../packages/server/src/commands/configure.ts), [`code://packages/server/src/commands/status.ts`](../../../../packages/server/src/commands/status.ts), and [`code://packages/sdk/src/host/root.ts`](../../../../packages/sdk/src/host/root.ts).

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - People config schema, alias, and doctor check](task-01-people-config-and-doctor.md) | done | - |
| [02 - Configure, CLI refusals, startup, and status](task-02-configure-cli-and-status.md) | done | 01 |
| [03 - Unified config writer, root _meta, docs, and parity tests](task-03-remote-meta-and-tests.md) | done | 02 |

## Risks and tradeoffs

- **What turning people on changes** - Connections can sign in with a person token beside the deployment token.
  With people off, only the deployment token connects unless `withoutConnectionToken` is set.
  Turning people off remotely locks every person out on the next restart so only the deployment token works.
  File access defaults to `controlled` (scoping non-root users to configured paths and user folders) instead of whole-disk access.
  Sessions gain explicit owners (`user:<id>` or `root:<host>`), per-person approvals, grant enforcement, and isolated visibility.
- **Empty directory lock-in** - Starting with `people.enabled: true` and no users file admits only the deployment token (root) until a person is added.
  Clear startup and `ahpd status` messages prevent operators from thinking the daemon is broken.
- **Stale status cache** - Caching user count only at startup would mislead after `ahpd user add`; `ahpd status` reads live count from `usersFile`.

## Resume state

- **Done so far:** Tasks 01, 02, and 03 are built and verified; see [implemented.md](implemented.md).
- **Next action:** None; plan is built.

## Final verification checklist

- [x] `"people": { "enabled": true, "file"?: string }` works with default `users.json` beside config file.
- [x] Deprecated `"users": "<path>"` still enables people, refuses simultaneous `users` and `people`, and triggers an `ahpd doctor` rewrite suggestion.
- [x] First `ahpd configure` asks "Manage people on this host?" (default yes) separately from adding a person, and rewrites legacy `users` into `people`.
- [x] Missing users file starts with root-only access and reports "people on, no one added yet" on start and live in `ahpd status`.
- [x] `user`, `team`, `token`, and `node` CLIs refuse with `"people": { "enabled": true }` when people are off.
- [x] `people` is classified `root-only` in `CONFIG_KEY_CLASS`, carries `PEOPLE_OFF_NOTE` on schema, warns on remote on-to-off transitions, and passes full HTTP/WS parity tests.
- [x] Root state `_meta` exposes `ahpd.people: { enabled, empty? }` with `empty` shown only to root or `user:read` holders.
- [x] `withoutConnectionToken` combined with `people.enabled: true` (or `--users`) is refused at startup, CLI, HTTP, and WS.
- [x] Full build, typecheck, test suite, and CI pass with zero regressions.
