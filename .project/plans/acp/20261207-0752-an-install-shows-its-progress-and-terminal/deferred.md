---
title: An install shows its progress and its terminal - deferred
date: 2026-12-07
---

Softov split the brief into steps on 2026-12-07: "we could start by steps. first doing the progress and install." The sign-in half waits for the next plan, and the client half is ahpw's.

| What | Why it waits | Where it goes |
| --- | --- | --- |
| A `login` operation on an ACP agent's row, offered where its server lists a `terminal` auth method, or where its row names a terminal sign-in; it runs the command with the method's `args` and `env` in a host terminal, a zero exit drops the sign-in alert and checks the agent again, and it needs `config:change` | Softov's scope, 2026-12-07 | the next acp plan, from the brief [an-acp-agent-installs-and-signs-in-with-progress](../../../briefs/an-acp-agent-installs-and-signs-in-with-progress.md) |
| The bridge advertises `clientCapabilities.auth.terminal` only where the host can run a terminal sign-in | Softov's scope, 2026-12-07 | the same plan |
| The `antigravity` row names `agy acp --login`. Softov: it "does something like a link to open"; it prints a sign-in URL to open, then takes a pasted code, and exits. `agy` is not installed here, so it is tested with scripted fakes | Softov's scope, 2026-12-07 | the same plan |
| The sign-in terminal belongs to the person who pressed Login, and closes when the login exits. Softov, 2026-12-07: "Only who pressed Login". The owner rule this plan builds in task 02 is what it reuses | Softov's scope, 2026-12-07 | the same plan |
| Login signs in the daemon's own user, the one an agent uses with no `acp-login` connector, and needs `config:change`. Softov, 2026-12-07: "Daemon user now, connectors later" | Softov's scope, 2026-12-07 | the same plan |
| Login into an `acp-login` connector's own profile, such as a connector whose `env` names its own `HOME` | Softov, 2026-12-07: "Daemon user now, connectors later" | unplanned, after the login plan |
| ahpw draws `root/progress` as one notification per token, closed by the frame where `progress >= total`, titled from `_meta["x-ahpd.title"]` and showing `message` | ahpw is another repository, built after the host side | ahpw, `src/bridges/agents.ts` or a root listener |
| ahpw opens the terminal a frame names in `_meta["x-ahpd.terminal"]`, or the answer's `terminal`, and shows the answer's `output` for a failed install | the same | ahpw, `src/resources/agents/` |
| ahpw draws the row's `operation: { id: 'install', status: 'running' }` as a running Install, and keeps the button off while it runs | the same | ahpw, `src/resources/operations/` |
