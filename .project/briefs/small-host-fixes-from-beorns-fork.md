---
title: Five small host fixes come from beorn's fork
created: 2026-12-01
refs:
  - git://da2af9b01 - the commit of ahpd the facts were checked at
  - git://3816350c8 - beorn's fork sets `VSCODE_AGENT_ZSH_FIXUPS=1` for a zsh that a session holds
  - git://153edb33c - beorn's fork sets `types` to `["node"]` in `tsconfig.base.json`
  - git://078786736 - beorn's fork names the client that keeps a session awake, among other sleep changes
  - git://0e5a973ef - beorn's fork passes `-c diff.autoRefreshIndex=false` to every hardened `git diff`
  - git://5b52f027f - beorn's fork keeps one redaction marker on a URL cleared twice
  - "[code://packages/server/shellintegration/shellIntegration-rc.zsh#L109-L116](../../packages/server/shellintegration/shellIntegration-rc.zsh#L109-L116) - the shipped zsh script turns off bang history and turns on inline comments when `VSCODE_AGENT_ZSH_FIXUPS` is `1`"
  - "[code://packages/sdk/src/machines/terminals.ts#L440-L451](../../packages/sdk/src/machines/terminals.ts#L440-L451) - a shell's flags, set as VS Code sets them, with no zsh fixups"
  - "[code://packages/sdk/src/machines/terminals.ts#L313](../../packages/sdk/src/machines/terminals.ts#L313) - the terminal's claim, in scope where the flags are set"
  - "[code://tsconfig.base.json#L1-L19](../../tsconfig.base.json#L1-L19) - the shared compiler options, with no `types` key"
  - "[code://package.json#L26](../../package.json#L26) - the root typecheck, `tsc -p tsconfig.json --noEmit`"
  - "[code://package.json#L46](../../package.json#L46) - `@types/node` at the root"
  - "[code://packages/sdk/src/host/sleep.ts#L208-L216](../../packages/sdk/src/host/sleep.ts#L208-L216) - `watched` answers yes or no"
  - "[code://packages/sdk/src/host/sleep.ts#L248](../../packages/sdk/src/host/sleep.ts#L248) - the refusal says \"a client watches it\""
  - "[code://packages/sdk/src/host/sleep.ts#L359](../../packages/sdk/src/host/sleep.ts#L359) - a refused sleep is logged with the refusal"
  - "[code://packages/sdk/src/types/host.ts#L2195-L2202](../../packages/sdk/src/types/host.ts#L2195-L2202) - a connection has a `clientId` and, from the listener, a `socket` number"
  - "[code://packages/sdk/src/repo/hardened.ts#L14-L36](../../packages/sdk/src/repo/hardened.ts#L14-L36) - `gitArgv`: the hardened `-c` pairs, and `--ignore-submodules` for `diff`, with no `diff.autoRefreshIndex`"
  - "[code://packages/sdk/src/sessions/changes.ts#L54-L60](../../packages/sdk/src/sessions/changes.ts#L54-L60) - the changeset reads run with `GIT_OPTIONAL_LOCKS=0`, so a `git status` writes no index"
  - "[code://packages/server/src/redaction.ts#L24](../../packages/server/src/redaction.ts#L24) - `URL_WITH_QUERY`, whose query part stops at a `<`"
  - "[code://packages/server/src/redaction.ts#L37-L40](../../packages/server/src/redaction.ts#L37-L40) - `redactUrlForLog` adds `?<redacted>` to what it matched"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostTerminalManager.ts#L339-L343 - VS Code sets `VSCODE_AGENT_ZSH_FIXUPS=1` for a session's claim on zsh
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/logRedaction.ts#L20 - VS Code's `URL_WITH_QUERY`, the same pattern as ahpd's
  - https://git-scm.com/docs/git-config#Documentation/git-config.txt-diffautoRefreshIndex - `diff.autoRefreshIndex`, on by default, makes `git diff` refresh the index's stat data
---

# Five small host fixes come from beorn's fork

beorn's fork carries five small fixes that ahpd's host lacks.
Each one is a line or two, and none depends on another.
The goal is to take each one where the defect is still on ahpd's main.

## What others do

- VS Code sets `VSCODE_AGENT_ZSH_FIXUPS=1` for a terminal that a session claims, when its shell is zsh.
  A client's terminal and a bash shell do not get it.
  beorn's fork does the same (`git://3816350c8`).
- beorn's fork sets `types: ["node"]` in `tsconfig.base.json` (`git://153edb33c`).
  Without it, `tsc` loads every `@types` package in each `node_modules/@types` above the project.
  A checkout under a folder with `@types/bun` failed the typecheck there.
  His commit also adds `es2024.promise` to `lib`, for three tests that used `Promise.withResolvers`.
- beorn's fork names the channel, the client id and the socket that keep a session awake, in the sleep refusal (`git://078786736`).
  The same commit adds a `stop` sleep reason that reads a field only his fork has.
- beorn's fork passes `-c diff.autoRefreshIndex=false` to every `git diff` that `gitArgv` builds (`git://0e5a973ef`).
  Git's docs say that `git diff` refreshes the index's stat data when this is on, which is the default.
  His fork saw a stat-only change rewrite the index with `GIT_OPTIONAL_LOCKS=0` set.
- beorn's fork lets `URL_WITH_QUERY` take an earlier `<redacted>` marker into its match, so a second pass gives one marker (`git://5b52f027f`).
  VS Code's `URL_WITH_QUERY` is the pattern ahpd has, so VS Code has the same defect.

## What ahpd has today

- ahpd ships the zsh script that reads `VSCODE_AGENT_ZSH_FIXUPS` ([`code://packages/server/shellintegration/shellIntegration-rc.zsh`](../../packages/server/shellintegration/shellIntegration-rc.zsh#L109-L116)).
  No code sets it ([`code://packages/sdk/src/machines/terminals.ts`](../../packages/sdk/src/machines/terminals.ts#L440-L451)).
  In an agent's zsh, the `!` in `echo "a!b" # note` is read as history expansion, and the `#` is not a comment.
  The terminal's claim is in scope where the flags are set ([`code://packages/sdk/src/machines/terminals.ts`](../../packages/sdk/src/machines/terminals.ts#L313)).
- `tsconfig.base.json` has no `types` key ([`code://tsconfig.base.json`](../../tsconfig.base.json#L1-L19)).
  `@types/node` is a root dependency ([`code://package.json`](../../package.json#L46)), and no package sets `types` itself.
  No ahpd source or test uses `Promise.withResolvers`.
- The sleep check answers yes or no for a watched session ([`code://packages/sdk/src/host/sleep.ts`](../../packages/sdk/src/host/sleep.ts#L208-L216)).
  The refusal says "a client watches it" ([`code://packages/sdk/src/host/sleep.ts`](../../packages/sdk/src/host/sleep.ts#L248)), and the log carries that text ([`code://packages/sdk/src/host/sleep.ts`](../../packages/sdk/src/host/sleep.ts#L359)).
  A connection has a `clientId` and, from the listener, a `socket` number ([`code://packages/sdk/src/types/host.ts`](../../packages/sdk/src/types/host.ts#L2195-L2202)).
  PR #548 made an archived chat with no turns sleep, which covers the case beorn's `stop` reason was for.
- `gitArgv` turns off the fsmonitor and submodule recursion, and adds `--ignore-submodules` to `diff` ([`code://packages/sdk/src/repo/hardened.ts`](../../packages/sdk/src/repo/hardened.ts#L14-L36)).
  It passes no `diff.autoRefreshIndex`.
  The changeset reads run with `GIT_OPTIONAL_LOCKS=0` ([`code://packages/sdk/src/sessions/changes.ts`](../../packages/sdk/src/sessions/changes.ts#L54-L60)).
- `URL_WITH_QUERY`'s query part stops at a `<` ([`code://packages/server/src/redaction.ts`](../../packages/server/src/redaction.ts#L24)).
  On a URL already cleared, it matches up to the `?`, and `redactUrlForLog` adds a second marker ([`code://packages/server/src/redaction.ts`](../../packages/server/src/redaction.ts#L37-L40)).
  A check at this commit turned `https://h.example.com/x?a=1` into `https://h.example.com/x?<redacted>` on the first pass, and `https://h.example.com/x?<redacted><redacted>` on the second.

## Who writes

- beorn's fork carries the five commits.
- [a-plugins-failure-is-recorded-without-its-secrets.md](a-plugins-failure-is-recorded-without-its-secrets.md) masks a plugin's line where it is made, and the served row masks it again.
  That brief needs the one-marker fix first.
- No open PR and no other worktree changes `terminals.ts`, `tsconfig.base.json`, `sleep.ts`, `hardened.ts` or `redaction.ts`.

## The change

- A terminal that a session claims gets `VSCODE_AGENT_ZSH_FIXUPS=1` when its shell is zsh, as VS Code does.
- `tsconfig.base.json` sets `types` to `["node"]`.
- A sleep refused for a watcher names the channel, the client id, and the socket where the connection has one.
- Every `git diff` that `gitArgv` builds gets `-c diff.autoRefreshIndex=false`.
- `redactSecretsInText` gives one marker on a URL, however many passes clear it.

## Open points

- Whether the root typecheck and each package's build pass with `types: ["node"]`.
- Whether a host `git diff` writes the index on a stat-only change with `GIT_OPTIONAL_LOCKS=0`, as beorn's fork saw.
