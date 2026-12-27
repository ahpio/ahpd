---
title: "Handoff: where ahpd stands, and what is pending"
---

# Handoff: where `ahpd` stands, and what is pending

Current progress and pending items only, as of 2026-12-27. *Outside this repository* was last checked on 2026-11-04, apart from the ahpw follow-ups listed under it.
`node .agents/skills/do-spec/scripts/plans.mjs` lists the backlog, and each plan's Resume state is its detail. What merged is in `git log`, and what was released is in [docs/updates/](../../docs/updates/).

## The release

- **0.18.0 is released**, from the tag `v0.18.0` on `1d02c099c` on 2026-12-23 (#793, release run 51284406886). npm serves the 16 packages at `latest: 0.18.0`. Softov chose to release it with no rc.2. #777 to #791 merged after rc.1, among them the first `@ahpd/messaging`, `@ahpd/whatsapp` and `@ahpd/flow`, so no rc carried them. [pending/release.md](../pending/release.md) has the steps.
- **ahpw 0.12.0 is released**, from `v0.12.0` on 2026-12-23 (run 51296708391). npm serves `@ahpd/web` at `latest: 0.12.0`.
- 0.17.0 went out without the working day, the ahpapp check or the part check's steps 2 and 3. 0.18.0 went out with no rc day. Whether those checks ran since is not recorded here.
- Everything merged after `v0.18.0`, #795 to #827, is on main only and in no rc. Softov chose on 2026-12-27 to keep the notes as a draft in [pending/release-0-19-notes.md](../pending/release-0-19-notes.md) until the rc commit moves them to `docs/updates/v0_19.md`. The draft covers #795 to #827.
- `@ahpd/services`, `@ahpd/deploy` (#827) and `@ahpd/instagram` (#826) are in `PUBLISHED`, but npm has none of the three names. Before the rc tag, Softov publishes a placeholder of each and adds its trusted publisher, as for the messaging plugins, in [pending/release.md](../pending/release.md#0-19-0).
- #825 fixed what #797 broke on a host with people: a plugin makes its own delegation with `host.delegate`, only with the person's live proof. A bot's owner saving it makes its `session:create` delegation, and a machine's owner making or starting it makes its `vault:read` one. Machines with no person present and bots owned by a team or a project still wait, in the plan's `deferred.md`.
- `advancedTools` stays in 0.19 and goes in 0.20 (Softov, 2026-12-27).
- The drop of `advancedTools` and `--advanced-tools` is set for 0.19 (#776). Both still work in 0.18.
- The fork `@ahpio/sandbox-runtime` is `0.0.84` under `latest`, pinned in `packages/computer` (#765, #767). Upstream issue anthropics/sandbox-runtime#921 is a flaky proxy test seen once on macOS, not ours to fix.
- The ahpd part runs pi 1.10.0, where CI ran 1.9.1, as [the-ahpd-part-runs-dependencies-ci-did-not-test.md](../problems/the-ahpd-part-runs-dependencies-ci-did-not-test.md) says.

## Done: services and deploy

The services and deploy briefs ([the-host-keeps-a-machines-services.md](../briefs/the-host-keeps-a-machines-services.md)) are built through #823, except the `kubernetes` kind.

- An Agy (antigravity) builder session, `ahp-session:/d5f5b1d7-5ad2-4df0-938f-c0bb4f78f729` in the worktree `/github/ahpd.worktrees/d5f5b1d7`, built #818 to #823. A reviewer session, `ahp-session:/5197fb60-ff81-4051-835b-2a1db2094e21`, reviewed each PR and took every choice to Softov. On 2026-12-27 Softov moved development to the reviewer session and left the builder idle. Its branches are kept, because its worktree uses them.
- The flow that worked:
  1. The builder writes a plan and asks its open choices.
  2. The reviewer checks the plan's claims in the code and upstream, then asks Softov each choice, with options and the recommended one first. An access change lists what it opens: identity, grants, reach.
  3. The builder records each answer as "Softov, <date>, chose X over Y", builds, and opens a PR.
  4. The reviewer reads the diff and CI, and sends fixes. It merges only on Softov's word.
- Check a builder's claim about an upstream tool against that tool's source. #822's fake server accepted a `POST /process` body that real process-compose refuses. A test against the real binary found it, and a wrong CLI flag.
- Deferred, each in its plan's `deferred.md`:
  - `kubernetes`, postponed by Softov on 2026-12-27 until there is a real cluster to try it on. `kubectl rollout restart` already needs `patch` on `deployments`, so a restart-only kind does not need less RBAC than one that updates images.
  - systemd-system: `LoadCredentialEncrypted=`, distro units ahpd did not write (nginx, postgres), and `exec` actions, `health.exec` and `settings.deliver.file` on its rows.
  - process-compose: two new rows saved before either starts block each other, so the README says to start each first. Also replicas, memory polling, cron catch-up and `extensionPrefix`.
  - In the services brief: provisioning (packages, the supervisor, OS users, folders), and `ahpd cgroup exec` with a kernel memory cap, which has no brief.
- Each plan's *Answers* table under `.project/plans/` holds the choices behind its PR. The main lines:
  - **Services** (#810, #812, #821, #822):
    - `service:configure` runs no code, and a new env name needs `service:command`.
    - The file-only `remoteCommands` blocks command changes for every caller, root included.
    - `allowedUsers` is strict for every kind: each OS user a unit runs as must be listed, and root is refused.
    - `env` holds secrets only, and writes from agent tools are opt-in.
    - `systemd-system` is opt-in. It runs units as other OS users through the root helper `ahpd-systemd-helper.cjs`, by `sudo -n` and the policy file `/etc/ahpd/systemd-helper.conf`. The helper allows only listed unit sections and keys, refuses `Group=` and the `+` and `!` prefixes, and runs with a fixed `PATH`. Secrets reach the unit as plain `LoadCredential=` files in root-only folders.
    - `process-compose` is opt-in and needs process-compose 1.124.0 or later. It talks only over a Unix socket with an optional `--token-file`, and all five of its options are file-only. Saving marks a running row `pendingApply`. `apply` and `restart` update only their own process, through `POST /process`. A new row is added by `project update` only after the running project's `fileNames` match `baseFiles + file`, and only while no other row waits.
  - **Deploy** (#813, #814, #818, #819):
    - Releases and deployments are instance lists keyed `<service>/<release>`. Rollback never fetches.
    - Service rows carry live `deployed` and `deploying` fields, without `whoAsked`. They come through the opt-in `host.registerListFields`, and the owning list sets `acceptsFields: true`.
    - The `image` strategy is off by default. It pulls only from the root-only `image.allowedImages`.
    - It logs in with that service's vault secret, in a temporary `DOCKER_CONFIG`. One daemon address is pinned for every call.
    - It refuses a rootful daemon unless the file-only `allowRootfulDaemon` is set. It switches by retagging `ahpd-deploy/<service>:current`.
  - **Config writes** (#815, #816):
    - HTTP `/config/set` and WS `root/configChanged` share one writer and one read path.
    - `CONFIG_KEY_CLASS` sorts every key as file-only, root-only, or `config:change`. File-only is the three token keys and `plugins`, and an unclassified key counts as file-only.
    - Both reads mask `mcpServers` env and headers, `shellEnv` values, and URL userinfo in `pluginMarketplaces`, `mcpServers.<name>.url` and `issuer`.
    - A write the next start would refuse is refused.
  - **People** (#817):
    - `"people": { "enabled": true, "file": "./users.json" }` is the switch, and it is root-only.
    - A bare `users` path is read as people on, and writing `users` is refused. `--users` turns people on.
    - `withoutConnectionToken` together with people is refused everywhere.
    - People off means only the deployment token connects, not that every connection is root.

## Next: VS Code after 0.17

The last comparison with VS Code's agent host was VS Code main at `9f04a0193e28`, from 2026-11-30. It gave the 35 briefs of `ab6a7eda9` and the 60 plans of `8f2d14ff2`, which 0.17 shipped.

- VS Code main was at `dcaeb1065f91` on 2026-12-16. 274 commits under `src/vs/platform/agentHost` landed after `9f04a0193e28`. The newest are perf work on Copilot sessions and transcripts.
- The next comparison reads those commits from `9f04a0193e28` to main. It looks at `node/agentService`, `node/protocolServerHandler`, `common/agentHostExtensionProtocol.ts`, `node/claude/` and `node/chatContributions/`, as the last one did.
- It writes one brief per change ahpd should follow, as `ab6a7eda9` did, and lists what it leaves out and why. Softov answers the briefs before any plan.
- [briefs/vscode-methods-ahpd-does-not-serve.md](../briefs/vscode-methods-ahpd-does-not-serve.md) counts the `vscode/*` methods at `ddbdd50a9ed1`. The comparison counts them again at main.
- [problems/vscode-shows-a-line-before-a-turns-end-that-ahpw-and-ahpapp-do-not.md](../problems/vscode-shows-a-line-before-a-turns-end-that-ahpw-and-ahpapp-do-not.md) waits for research after 0.17.0, and fits this comparison.

## 2026-12-21 to 2026-12-27

- #781 to #791 merged before 0.18.0:
  - the messaging, WhatsApp and flow plugins (#781);
  - a bot that reaches only its own sessions (#782), and a manager bot over its workers (#787);
  - the weekly parts bump in its own PR (#783);
  - pi's live `baseUrl` and `apiKey` (#786), and its MCP ids (#788);
  - Allow All in a plugin's own agent (#789), and media in a bot's talk (#791);
  - the toolsets, tool policy and services briefs (#790, #792).
- #796 to #805 built the host prerequisites of the services brief:
  - `OperationCaller` for list operations (#796), and plugin relay proofs with `dlg_` delegations (#797);
  - runtime list kinds whose rows outlive the host (#798);
  - vault bindings and the CLI-only `ahpd vault exec` (#799), and file-only `readOnly` plugin options (#800);
  - per-row operations (#801), and row-narrowed grants `<subject>:<operation>:<pattern>` (#802, #803);
  - the full row key in `ListProcess.origin.row` (#804).
- #806 to #823 are the services and deploy work in *Done* above:
  - own-row secrets in `vault exec` (#806), list row secrets (#808), and `rowKey` on owned creates (#809);
  - `@ahpd/services` with systemd (#810) and launchd (#812), and the `rootOnly` option marker (#811);
  - `@ahpd/deploy` (#813, #814), live deploy fields on service rows (#818), and the `image` strategy (#819);
  - the shared config writer (#815, #816), and the people switch (#817);
  - the handoff (#820), `systemd-system` with `LoadCredential=` (#821), and `process-compose` (#822, #823).
- #824 to #827 after that: the handoff and the 0.19 notes draft (#824), plugin delegations for bots and computer (#825), and publishing services and deploy (#827). #825 and #827 also gave the deploy image tests room for a slow Windows shard.
- Holes found in review and fixed before merge:
  - #810: a newline in a unit field injected `ExecStartPre=`.
  - #815: the HTTP config route could unset `users` or change the token file with only `config:write`.
  - #815: `shellEnv` values reached every `config:read` holder.
  - #817: a host started with `--without-connection-token` accepted people on, and then could not start.
  - #819: the rootless check and the pull could reach two different Docker daemons.
  - #821: `Group=docker` and unchecked `[Unit]` and `[Install]` keys reached root through the helper, and credential writes followed symlinks.
  - #822: `apply` sent a body real process-compose refuses, and adding one new row could start other rows nobody asked for.
- Another session built the Instagram connector, merged as #826. Its live checks wait in [pending/instagram-connector-checks.md](../pending/instagram-connector-checks.md).

## 2026-12-17 to 2026-12-20

- #752 to #777 merged, among them the account plan usage work (#757 to #759), the Claude provider templates (#761), the per-session pull request attachment (#763), `clientToolTimeoutMs` defaulting to `0` (#764), and the sandbox runtime pins (#765, #767).
- Fixes from the problem triage: #769 (a refused restart answers an ahp caller `-32009`, not `-32603`), #770 (a minute limit counts usage under a plugin store, through `meteredUsage`; the test is at the store, and the wiring in `run.ts` has none), #771 (`ahpd join` backs off on a proxy's 5xx), #772 (the resume check reads `'read-only'`, which changed no behaviour because an earlier check already refused such a chat), #766 (the Windows update moves the plugins in the configuration folder).
- #773: `@` lists files where `rg` is not on the PATH, through `git ls-files` in a git folder. A folder that is not a git repository lists nothing and logs one message that names the fix. The daemon key `ripgrepPath` names the program, and `ahpd doctor` warns when `rg` is missing. A bundled or downloaded `rg` (way 3 of the brief) is open, to be built if non-git folders need `@`.
- #768 deleted 13 CI-flake problem notes, with no failure in the 32 failed `ci.yml` runs from 2026-12-02 to 2026-12-18, apart from two cases that failed before their fixes. That is 17 days without a failure, not a proof of a fix. The held catalogue and machine commands cases were never fixed, so a sighting needs a new note.
- #774 deleted the session picker note (`formOrdered` puts `computer`, `isolation` and `branch` first) and rewrote [an-absolute-path-after-at-is-read-as-relative.md](../problems/an-absolute-path-after-at-is-read-as-relative.md), whose code `02465e19d` had replaced. Nobody has typed an absolute path after `@` since that change, so the symptom is not known to be gone.
- #777 recorded the idea [the root config keys are audited](../ideas/the-root-config-keys-are-audited-for-keys-that-do-nothing.md): keys the root lacks, and keys that exist and do nothing.
- A triage of all 47 notes against main on 2026-12-19 found several "still open" verdicts stale (the absolute path and read-only notes were). Verify a note's claim in the code before building a fix from it.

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

- Each tag and each npm approval is his. The checks 0.17.0 and 0.18.0 skipped (the working day, ahpapp `b794b3d`, the part check's steps 2 and 3) are not recorded as run.
- Whether and when to publish `@ahpd/services` and `@ahpd/deploy`, and the next release, are his. Any service or deploy follow-up starts with his choices.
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
- [problems/a-client-completes-a-call-it-does-not-run.md](../problems/a-client-completes-a-call-it-does-not-run.md): `d0e1e492d` refuses a call the agent did not start, but a call the chat does not hold is still dispatched, and `pending-confirmation` was not checked. Narrow the note or close it.
- [problems/the-image-of-a-version-not-on-npm-cannot-install-a-plugin.md](../problems/the-image-of-a-version-not-on-npm-cannot-install-a-plugin.md): `8b7a85c9d` installs the sdk from the image's tarball. The `image` job passed on 0.18.0-rc.1, but whether it passed before the packages were approved is not known. Delete the note once a bump PR's `image` job is green.
- [problems/a-refused-back-turn-stays-working-in-another-window.md](../problems/a-refused-back-turn-stays-working-in-another-window.md): check it after a daemon restart.
- The API keys in his private env file were shown in a chat on 2026-11-11. Whether he rotated them is not recorded.

## Open problems

29 problem files are `open`. Two are major:

- [a-running-claude-turn-is-lost-while-the-cli-keeps-working.md](../problems/a-running-claude-turn-is-lost-while-the-cli-keeps-working.md): no sighting since 2026-10-07, held open on Softov's word.
- [a-github-mcp-sign-in-covers-ahpapps-composer.md](../problems/a-github-mcp-sign-in-covers-ahpapps-composer.md): fixed in ahpapp `b794b3d`, closes when he checks it on his daemon.

The other 27 are minor. Some wait on a choice of his: the askpass caller check, the bad meta header, a plugin option key from the environment, a plugin id with a slash, a run whose sessions run no turn, a model price on a pi row. The Windows CI flakes are gone from the list. Two test-hygiene notes remain: steering test cases that exempt whole keys, and nested-process cases that write checkpoints into the repository.

## The dev daemon

- Softov's dev daemon runs from `/github/ahpd` with `~/.config/ahpd/config-dev.json`, on ports 5180 and 37537. It runs from `src`, so a restart is all a merge needs. Never restart it or use its ports yourself. Check `git -C /github/ahpd log -1` before you ask for a restart.
- `/github/ahpd` is a shared checkout, and may hold Softov's uncommitted work. Work in a worktree from `origin/main`. Never use a bare `git stash` there: the stack is shared, and an agent's `git stash pop` once applied someone else's entry on 2026-12-19.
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
- A builder's PR is merged with `gh pr merge <n> --merge --match-head-commit <sha> --delete-branch=false`, so the merge is the commit that was reviewed and the builder's worktree keeps its branch. Then `git pull --ff-only` in a clean checkout.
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

- ahpw follow-ups from 2026-12-26, not checked in ahpw:
  - Users and Teams need no ahpw work (Softov, 2026-12-27): Settings already draws the People switch, a restart shows through `ahpd.restartNeeded`, and the empty case waits as the idea [a host with people and nobody in it raises an alert](../ideas/a-host-with-people-and-nobody-in-it-raises-an-alert.md);
  - render root-only settings, which a non-root caller receives as `readOnly`;
  - send `<set>` back unchanged for masked values: `shellEnv`, MCP env and headers, and URL userinfo;
  - show the `deployed` and `deploying` fields on service rows.

- ahpc's `cli/20261112-0821-create-session-waits-on-progress` is `planned` and can be built. A create that makes no machine sends no progress, so ahpc keeps its timeout for it.
- ahp-review has no remote. Its tree has edits that are not committed, among them `briefs/ahpd-merge-notes.md`. What ahpc lacks against ahpd is in `ahp-review/briefs/ahpc-catch-up.md`.
- ahpw's brief for the alert list and the switch needs a mockup before its plan. Until then ahpw's pages read `health`, which ahpd no longer sends.

## By Softov's hand

The checks in [pending/](../pending/), 44 files. [triage.md](../pending/triage.md) orders them, as checked on 2026-11-09. A check's file is deleted when it passes, so each file there still waits.
