---
title: "Handoff: where ahpd stands, and what is pending"
---

# Handoff: where `ahpd` stands, and what is pending

Current progress and pending items only, as of 2026-12-13. *Outside this repository* was last checked on 2026-11-04.
`node .agents/skills/do-spec/scripts/plans.mjs` lists the backlog, and each plan's Resume state is its detail. What merged is in `git log`, and what was released is in [docs/updates/](../../docs/updates/).

## The release

- 0.16.0 is released, from the tag `v0.16.0`. npm serves the 13 packages at `0.16.0` under `latest`, with `@ahpd/web` at `0.10.0`. Its notes are [v0_16.md](../../docs/updates/v0_16.md).
- `v0.17.0-rc.1` is tagged on 2026-12-12 (#729). Release run 49051480235 passed. npm serves the 13 packages at `0.17.0-rc.1` under `next`, and `@ahpd/web` at `0.11.0-rc.1` under `next`.
- Main holds the unreleased rc.2 section of [v0_17.md](../../docs/updates/v0_17.md). It holds #733 (No to every folder), #730 (the install PATH line) and #734 (a connector's first auth kind). CI on main is green at #733.
- rc.2 is not tagged. Tagging it is Softov's call.
- What 0.17.0 still needs is in [pending/release.md](../pending/release.md#before-0170). Open there: the [ahpd part check](../pending/the-ahpd-part-of-a-release.md) on rc.1, which has no rc.1 result yet. Softov's working day on rc.1 with ahpw's rc. The ahpapp check against the GitHub MCP sign-in. Then the bump to 0.17.0 and ahpw 0.11.0.

## 2026-12-13

- Commit author emails were rewritten to drop a former employer address, and every branch was force-pushed. Every commit id before 2026-12-13 changed, tags included. An old `git://` ref in `.project/` may name an id main no longer has. Of those, #731 and #732 fixed the ones they touched, and the rest are not checked. Match an old id by its date and patch id.
- Commit only as `Softov <lfs@softov.dev>`, with no Claude co-author trailer.
- 468 merged or obsolete branches are deleted from GitHub. Left on origin: `main`, and the parked `container/20261121-2250-a-chat-sandbox-trusts-a-host-ca`. The deleted branch heads are listed in [deleted-2026-12-13.txt](file:///home/softov/ahpd-branch-backup/deleted-2026-12-13.txt), outside the repository.
- #731 brought notes from the old machine: the briefs [a-refused-socket-handshake-writes-a-log-line.md](../briefs/a-refused-socket-handshake-writes-a-log-line.md) and [a-thing-has-an-id-and-a-tree-of-values.md](../briefs/a-thing-has-an-id-and-a-tree-of-values.md), and the DeepSeek problem below.
- The problem of a DeepSeek session whose tools change is gone. #727 brought the Claude Agent SDK 0.3.346, whose CLI is 2.1.346. Two sessions on `claude-deepseek` were checked on 2026-12-13: two client tools set between turns, and a ToolSearch that loads one. The CLI now announces added tools as text, and ToolSearch answers with `tool_reference`, which DeepSeek takes. Every turn ended. The problem file is deleted.
- The agents `claude-deepseek` and `claude-deepseek-build` are on Softov's daemon, copied from the old machine. Each reads its key from the vault as `host:deepseek`, which Softov set. The build agent's allow list no longer names `/home/softov/tmp/ahpd-test`. Each leaves `ANTHROPIC_AUTH_TOKEN` out, since rc.1 refuses `null` for a key variable. #736 fixes that for rc.2. The daemon holds no such variable to pass on.
- #732: the [host CA plan](../plans/container/20261121-2250-a-chat-sandbox-trusts-a-host-ca/plan.md)'s Resume state says tasks 01 to 03 are built on the parked branch, not on main. It stays parked until a feature turns TLS termination on, likely [a-machine-never-holds-the-git-token.md](../briefs/a-machine-never-holds-the-git-token.md).
- #733 and #734 merged, green.

## Waiting for Softov

- The 0.17 steps above: the rc.2 tag, the working day, and the 0.17.0 tag. Each tag and each npm approval is his.
- His answers of 2026-12-11 on three problems (#726):
  - [The lost Claude turn](../problems/a-running-claude-turn-is-lost-while-the-cli-keeps-working.md) stays open and does not block 0.17.0.
  - [The GitHub MCP sign-in over ahpapp's composer](../problems/a-github-mcp-sign-in-covers-ahpapps-composer.md) closes once ahpapp `b794b3d` is checked on his daemon.
  - [VS Code's line before a turn's end](../problems/vscode-shows-a-line-before-a-turns-end-that-ahpw-and-ahpapp-do-not.md) is researched after 0.17.0.
- `@agentclientprotocol/sdk` stays on `^1.9.0`. 2.x is a major version with a new peer, and needs a migration plan (#727).
- Plans that wait on him:
  - [host/20261202-0142-a-host-tool-words-its-own-question](../plans/host/20261202-0142-a-host-tool-words-its-own-question/plan.md): task 03 waits for his recording of what Claude Code's ACP adapter and Codex send for a host tool call.
  - [container/05-p12-off-host-machine-reaches-models-via-proxy](../plans/container/05-p12-off-host-machine-reaches-models-via-proxy/plan.md): built, and waits for a VM session by hand with `modelGateway: true` and a real provider.
  - [container/20261030-1141-a-vm-is-made-on-a-server](../plans/container/20261030-1141-a-vm-is-made-on-a-server/plan.md): task 01 waits for [pending/vm-01-dev02-libvirt.md](../pending/vm-01-dev02-libvirt.md).
  - [container/20261202-0142-an-environment-without-an-owner](../plans/container/20261202-0142-an-environment-without-an-owner/plan.md), `draft`: task 01 ends by asking him.
  - [host/20261031-1200-the-sdk-text-is-plain](../plans/host/20261031-1200-the-sdk-text-is-plain/plan.md), `draft`: he answers the *Choices to check* of [research/sdk-plain-text-strings.md](../research/sdk-plain-text-strings.md).
  - container/02 has three tasks `blocked`. container/05 is the parent of p12.
- Waiting on others: [claude/20261202-0142-a-hook-shows-its-outcome](../plans/claude/20261202-0142-a-hook-shows-its-outcome/plan.md) task 02 waits for the Claude Agent SDK. [pending/ahp-1-2-0-package.md](../pending/ahp-1-2-0-package.md) waits for AHP 1.2.0 on npm; npm serves 1.1.0 on 2026-12-13.
- Other open plans: host/100 and claude/20261109-2012 are `active`, and plugin/52 is `draft`. `plans.mjs` lists them.
- Briefs that wait for his word to plan:
  - [plugins-are-a-sessions-extensions.md](../briefs/plugins-are-a-sessions-extensions.md), [a-todo-app-is-the-first-agent-app.md](../briefs/a-todo-app-is-the-first-agent-app.md) and [a-crm-is-the-second-example-kind.md](../briefs/a-crm-is-the-second-example-kind.md). Plan 2 of the CRM waits for his word.
  - [agent-extensions-are-a-sessions-plugins.md](../briefs/agent-extensions-are-a-sessions-plugins.md) and [artifact-integrations.md](../briefs/artifact-integrations.md). The later integration plans wait in the brief: actions, automation and consent, Autopilot on Create PR, a window's own integrations.
  - [vs-code-shows-the-claude-context-figure.md](../briefs/vs-code-shows-the-claude-context-figure.md) waits for "plan it".
  - [the-terminal-tool-runs-on-windows-when-set.md](../briefs/the-terminal-tool-runs-on-windows-when-set.md): where the setting lives, and its name.
  - [a-bot-session-is-made-where-the-bot-is-offered.md](../briefs/a-bot-session-is-made-where-the-bot-is-offered.md), [plugin-runtimes-external.md](../briefs/plugin-runtimes-external.md), [the-change-counters-agree.md](../briefs/the-change-counters-agree.md), [the-text-a-person-reads-is-plain.md](../briefs/the-text-a-person-reads-is-plain.md), [a-tunnel-token-that-lasts.md](../briefs/a-tunnel-token-that-lasts.md), [the-policy-check-is-a-server-setting.md](../briefs/the-policy-check-is-a-server-setting.md) and [ideas/acp-resumable-doubt.md](../ideas/acp-resumable-doubt.md).
- [briefs/a-claude-login-shows-its-account-and-plan.md](../briefs/a-claude-login-shows-its-account-and-plan.md) is covered by the built plugin/20261106-0438. Delete it on his word, with a `git://` ref in the plan.
- [problems/a-refused-back-turn-stays-working-in-another-window.md](../problems/a-refused-back-turn-stays-working-in-another-window.md): check it after a daemon restart.
- The API keys in his private env file were shown in a chat on 2026-11-11. Whether he rotated them is not recorded.

## Open problems

46 problem files are `open`, and one is `mitigated`. Two are major:

- [a-running-claude-turn-is-lost-while-the-cli-keeps-working.md](../problems/a-running-claude-turn-is-lost-while-the-cli-keeps-working.md)
- [a-github-mcp-sign-in-covers-ahpapps-composer.md](../problems/a-github-mcp-sign-in-covers-ahpapps-composer.md)

The other 44 are minor, most of them test cases that fail at random on Windows.

## The dev daemon

- Softov's dev daemon runs from `/github/ahpd` with `~/.config/ahpd/config-dev.json`, on ports 5180 and 37537. It runs from `src`, so a restart is all a merge needs. Never restart it or use its ports yourself. Check `git -C /github/ahpd log -1` before you ask for a restart.
- `/github/ahpd` is a shared checkout, and may hold Softov's uncommitted work. Work in a worktree from `origin/main`.
- An agent record that signed in from the daemon's environment needs `{ "fromEnv": "NAME" }` under its `env` since #596. Which of his records still lack it was not checked on 2026-12-13.
- A test daemon for checks: `source .project/pending/test-daemon.sh`, on port 39200. Check `ss -ltnp` before you start one, and stop it by pid.

## Tests

- Run one vitest suite at a time through the launcher: `node tools/test-run.mjs <package>`. It gives the run its own `TMPDIR` and home, as [DEVELOPER.md](../../DEVELOPER.md) says. A fresh worktree needs `node tools/schema.mjs` before the sdk suite.
- `packages/sdk/test/fixtures/wire.jsonl` is rewritten by every run and is not tracked. Never print it.
- An sdk host change is gated by the computer suite too. A change to the host's permissions or approval options is gated by every agent package's suite.
- A case that fails at random gets a problem file, to be fixed. A rerun is not the fix. A test that answers a bounded ask gives it room for Windows timers, about 15 ms a tick.
- `release.yml` runs the whole `pnpm test` before it publishes, so a flaky case can fail a tag run. After a bump, the `image` job fails until npm serves the new version.
- A PR that changes only `.project/` runs one `changes` job and skips the tests (#657). A push to main that changes only `.project/` starts no CI run (#560). Edge builds once a night at 06:00 UTC, and by hand.

## Merging

- Code goes through a PR on `ahpio/ahpd`. Show a PR's text in chat before opening it. Merge with `gh pr merge <n> -R ahpio/ahpd --admin --merge`, only on Softov's word.
- `check` and `check-windows` must both be green before a merge. No ruleset requires them.
- `gh pr checks` has no `--json` here, and `gh pr edit` fails. Read a job's log with `gh api repos/ahpio/ahpd/actions/jobs/<id>/logs`, and set a PR body with `gh api repos/ahpio/ahpd/pulls/<n> -X PATCH -F body=@<file>`.

## Builders

- Builders run as ahpd sessions over the MCP tools, each in a worktree. Since 2026-12-05 they run on the `claude` agent with `opus`, `worktree: false`, and `config: { "permissionMode": "dontAsk", "permissions": { "allow": ["Read", "Edit", "Write", "Bash", "Grep", "Glob"], "deny": [] } }`. Without `dontAsk` a session stops on permission prompts. A builder commits each task and stops on any fork its answers do not decide.
- A builder on DeepSeek no longer fails when its tools change between turns, since CLI 2.1.346. DeepSeek's `402 Insufficient Balance` stops a builder, which goes on after a top-up with `continue`.
- A builder's notice of a finished background command can be lost. Builders run the final suites in the foreground.
- A turn that a background notice started once failed to ask a question with `No turn is running to ask in`. Park the question and ask at Softov's next message.
- `list_agents` drops an agent that failed to open, with no reason. `get_session_context` once answered an empty transcript for a finished turn; the CLI transcript on disk had it.

## Open findings with no brief yet

- Each read of the session list starts one server per ACP preset that has `session/list`. A fix would answer from the record and ask the servers only on a refresh.
- A restored ACP session shows the host's added first-prompt text as the person's own words, in Codex and Gemini.
- `/mcp` keeps no session, so an MCP client is not a row in `x-ahpd-clients`. Softov likes an `Mcp-Session-Id` for it.
- The policy form saves a row that can do nothing: a `deny` with limits, or an empty `match`. A row's `pool` and a limit's `pool` are two things under one word.
- `@` lists nothing on a daemon whose PATH has no `rg`: [briefs/at-lists-files-without-rg-on-the-path.md](../briefs/at-lists-files-without-rg-on-the-path.md).
- An ACP server's stderr line with no level, such as gemini's, is logged at info.
- A Copy button beside a view's link needs a client-side copy action across ahpd's view checker, ahpw and ahpc.
- Two comments in `packages/sdk/src/host/tooling.ts` still name `heldAs`, which #191 removed.

## Outside this repository

- ahpc's `cli/20261112-0821-create-session-waits-on-progress` is `planned` and can be built. A create that makes no machine sends no progress, so ahpc keeps its timeout for it.
- ahp-review has no remote. Its tree has edits that are not committed, among them `briefs/ahpd-merge-notes.md`. What ahpc lacks against ahpd is in `ahp-review/briefs/ahpc-catch-up.md`.
- ahpw's brief for the alert list and the switch needs a mockup before its plan. Until then ahpw's pages read `health`, which ahpd no longer sends.

## By Softov's hand

The checks in [pending/](../pending/), 44 files. [triage.md](../pending/triage.md) orders them, as checked on 2026-11-09. A check's file is deleted when it passes, so each file there still waits.
