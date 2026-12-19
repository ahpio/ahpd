---
title: "Handoff: where ahpd stands, and what is pending"
---

# Handoff: where `ahpd` stands, and what is pending

Current progress and pending items only, as of 2026-12-16. *Outside this repository* was last checked on 2026-11-04.
`node .agents/skills/do-spec/scripts/plans.mjs` lists the backlog, and each plan's Resume state is its detail. What merged is in `git log`, and what was released is in [docs/updates/](../../docs/updates/).

## The release

- 0.17.0 is released, from the tag `v0.17.0` on 2026-12-16. npm serves the 13 packages at `0.17.0` under `latest`, and `@ahpd/web` at `0.11.0`. Its notes are [v0_17.md](../../docs/updates/v0_17.md), with the good stuff and *Upgrading* at the top.
- Three rcs came before it: rc.1 on 2026-12-12, rc.2 on 2026-12-14 and rc.3 on 2026-12-15, each with an ahpw rc.
- Softov tagged 0.17.0 after rc.3 without the working day, the ahpapp check or the part check's steps 2 and 3. The first 0.18 rc runs them.
- Release runs: 49748625709 for `v0.17.0`, and 49755582654 for ahpw's `v0.11.0`. Softov approved both on npm on 2026-12-16.
- 0.17.1 is in progress on 2026-12-17: #749 admits ahp-desk's own origin, which 0.17.0's origin rule refused, and #750 is the bump on top of it. Its steps are in [pending/release.md](../pending/release.md). ahp-desk 0.4.0 follows it.
- [pending/release.md](../pending/release.md) still lists the 0.17.0 steps as open. After 0.17.1, move them to *Done* and write *Before 0.18.0* with the two skipped checks.
- The ahpd part runs pi 1.10.0, where CI ran 1.9.1, as [the-ahpd-part-runs-dependencies-ci-did-not-test.md](../problems/the-ahpd-part-runs-dependencies-ci-did-not-test.md) says. Softov kept it for 0.17 to see its effect.

## Next: VS Code after 0.17

The last comparison with VS Code's agent host was VS Code main at `9f04a0193e28`, from 2026-11-30. It gave the 35 briefs of `ab6a7eda9` and the 60 plans of `8f2d14ff2`, which 0.17 shipped.

- VS Code main was at `dcaeb1065f91` on 2026-12-16. 274 commits under `src/vs/platform/agentHost` landed after `9f04a0193e28`. The newest are perf work on Copilot sessions and transcripts.
- The next comparison reads those commits from `9f04a0193e28` to main. It looks at `node/agentService`, `node/protocolServerHandler`, `common/agentHostExtensionProtocol.ts`, `node/claude/` and `node/chatContributions/`, as the last one did.
- It writes one brief per change ahpd should follow, as `ab6a7eda9` did, and lists what it leaves out and why. Softov answers the briefs before any plan.
- [briefs/vscode-methods-ahpd-does-not-serve.md](../briefs/vscode-methods-ahpd-does-not-serve.md) counts the `vscode/*` methods at `ddbdd50a9ed1`. The comparison counts them again at main.
- [problems/vscode-shows-a-line-before-a-turns-end-that-ahpw-and-ahpapp-do-not.md](../problems/vscode-shows-a-line-before-a-turns-end-that-ahpw-and-ahpapp-do-not.md) waits for research after 0.17.0, and fits this comparison.

## 2026-12-14 to 2026-12-16

- #741 fixed #740: a key that spent its credit sends a gateway call to the next connector, and the spent connector rests. The Claude logins pool moves on at `billing_error`.
- #745 added `x-ahpd/version`, which any connection may ask. ahpw #197 shows a newer ahpd on connect and on the host page. Update is offered to the host's own connection, and everyone else is shown `ahpd update`.
- #743, the Activepieces plugin with no pieces, merged on 2026-12-15.
- #744, the bot's parts bump, was closed on Softov's word. It dropped the Copilot lock's `libc` fields, so `npm ci` would install both 250 MB binaries. The next bump keeps them.
- #627 and #728 got comments from Softov that 0.17.0 ships their fixes. #627 is to be closed, and #728 waits for its reporter's rerun.
- A session worked in the shared checkout `/github/ahpd` on 2026-12-13 to 2026-12-15. It switched its branches, and one commit took two briefs Softov had not committed. They were taken out of #745 before it merged. They are kept on the local branch `wip/briefs-from-working-tree`, and a copy of the patch is at `~/briefs-wip-20261215.patch`. The files are `a-rule-runs-operations-on-things.md` and `a-thing-has-an-id-and-a-tree-of-values.md`. Work in a worktree, and add files by name.

## 2026-12-13

- Commit author emails were rewritten to drop a former employer address, and every branch was force-pushed. Every commit id before 2026-12-13 changed, tags included. An old `git://` ref in `.project/` may name an id main no longer has. Of those, #731 and #732 fixed the ones they touched, and the rest are not checked. Match an old id by its date and patch id.
- Commit only as `Softov <lfs@softov.dev>`, with no Claude co-author trailer.
- 468 merged or obsolete branches are deleted from GitHub. Left on origin: `main`, and the parked `container/20261121-2250-a-chat-sandbox-trusts-a-host-ca`. The deleted branch heads are listed in [deleted-2026-12-13.txt](file:///home/softov/ahpd-branch-backup/deleted-2026-12-13.txt), outside the repository.
- #731 brought notes from the old machine: the briefs [a-refused-socket-handshake-writes-a-log-line.md](../briefs/a-refused-socket-handshake-writes-a-log-line.md) and [a-thing-has-an-id-and-a-tree-of-values.md](../briefs/a-thing-has-an-id-and-a-tree-of-values.md), and the DeepSeek problem below.
- The problem of a DeepSeek session whose tools change is gone. #727 brought the Claude Agent SDK 0.3.346, whose CLI is 2.1.346. Two sessions on `claude-deepseek` were checked on 2026-12-13: two client tools set between turns, and a ToolSearch that loads one. The CLI now announces added tools as text, and ToolSearch answers with `tool_reference`, which DeepSeek takes. Every turn ended. The problem file is deleted.
- The agents `claude-deepseek` and `claude-deepseek-build` are on Softov's daemon, copied from the old machine. Each reads its key from the vault as `host:deepseek`, which Softov set. The build agent's allow list no longer names `/home/softov/tmp/ahpd-test`. Each leaves `ANTHROPIC_AUTH_TOKEN` out, since rc.1 refuses `null` for a key variable. #737 fixes that for rc.2. The daemon holds no such variable to pass on.
- #732: the [host CA plan](../plans/container/20261121-2250-a-chat-sandbox-trusts-a-host-ca/plan.md)'s Resume state says tasks 01 to 03 are built on the parked branch, not on main. It stays parked until a feature turns TLS termination on, likely [a-machine-never-holds-the-git-token.md](../briefs/a-machine-never-holds-the-git-token.md).
- #733 and #734 merged, green.

## Waiting for Softov

- Each tag and each npm approval is his. The 0.17 checks that were skipped wait for the first 0.18 rc.
- His two brief edits on `wip/briefs-from-working-tree`, above, wait for him.
- His answers of 2026-12-11 on three problems (#726):
  - [The lost Claude turn](../problems/a-running-claude-turn-is-lost-while-the-cli-keeps-working.md) stays open and does not block 0.17.0.
  - [The GitHub MCP sign-in over ahpapp's composer](../problems/a-github-mcp-sign-in-covers-ahpapps-composer.md) closes once ahpapp `b794b3d` is checked on his daemon. 0.17.0 went out without that check.
  - [VS Code's line before a turn's end](../problems/vscode-shows-a-line-before-a-turns-end-that-ahpw-and-ahpapp-do-not.md) is researched after 0.17.0, with the comparison above.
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
- `@` lists files in a git folder, and nothing elsewhere, on a daemon whose PATH has no `rg`. A bundled `rg` and a notice to the client are open: [briefs/at-lists-files-without-rg-on-the-path.md](../briefs/at-lists-files-without-rg-on-the-path.md).
- An ACP server's stderr line with no level, such as gemini's, is logged at info.
- A Copy button beside a view's link needs a client-side copy action across ahpd's view checker, ahpw and ahpc.
- Two comments in `packages/sdk/src/host/tooling.ts` still name `heldAs`, which #191 removed.

## Outside this repository

- ahpc's `cli/20261112-0821-create-session-waits-on-progress` is `planned` and can be built. A create that makes no machine sends no progress, so ahpc keeps its timeout for it.
- ahp-review has no remote. Its tree has edits that are not committed, among them `briefs/ahpd-merge-notes.md`. What ahpc lacks against ahpd is in `ahp-review/briefs/ahpc-catch-up.md`.
- ahpw's brief for the alert list and the switch needs a mockup before its plan. Until then ahpw's pages read `health`, which ahpd no longer sends.

## By Softov's hand

The checks in [pending/](../pending/), 44 files. [triage.md](../pending/triage.md) orders them, as checked on 2026-11-09. A check's file is deleted when it passes, so each file there still waits.
