---
title: How to run a session on weekdays at 08:30
created: 2026-12-25
refs:
  - "[code://docs/sdk/AUTOMATIONS.md](../../docs/sdk/AUTOMATIONS.md) - the schedule trigger, misfirePolicy and target"
  - "[code://docs/server/AUTOMATIONS.md](../../docs/server/AUTOMATIONS.md) - the automation commands"
---

# A session on weekdays at 08:30

Every Monday to Friday at 08:30, an agent does the same job: sums up what changed, checks the open pull requests, or plans the day.
A schedule is part of ahpd, so no plugin and no public URL is needed.

## The file

`~/.config/ahpd/automations/morning-standup.md`:

```markdown
---
title: Morning stand-up
enabled: true
session:
  provider: claude
  workingDirectories:
    - file:///work/api
triggers:
  - id: t1
    kind: schedule
    title: Weekdays at 08:30
    schedule:
      expression: 30 8 * * 1-5
      timeZone: America/Sao_Paulo
    misfirePolicy: skip
---

Write today's stand-up for this repository:

1. What was merged since the last working day, from `git log`.
2. Which pull requests wait for a review, from `gh pr list`.
3. Which CI runs failed on `main`, from `gh run list --branch main --status failure`.

Keep it under 15 lines.
```

The running daemon reads the file at once, with no restart.
`ahpd automation list` shows it:

```text
morning-standup  Morning stand-up  /work/api  30 8 * * 1-5 America/Sao_Paulo  on
```

## The fields

| Field | Value | Why |
| --- | --- | --- |
| `expression` | `30 8 * * 1-5` | Minute 30, hour 8, any day of the month, any month, Monday to Friday. `mon-fri` is the same |
| `timeZone` | An IANA zone | The default is `UTC`. A zone also follows daylight saving time |
| `misfirePolicy` | `skip` | A machine that was off at 08:30 does not run it late. `runOnce`, the default, runs it once when the daemon is back |

## New session or the same one

With no `target`, each morning is a new session.
To keep one session that reads yesterday's stand-up, add:

```yaml
target:
  kind: previousSession
```

To post into a chat a person already uses, such as a team's channel session:

```yaml
target:
  kind: chat
  chat: ahp-session:/...the chat's URI...
```

A run into a chat that is busy waits in its queue, and never steers the running turn.

## Move it to another host

```bash
ahpd automation export morning-standup --out morning-standup.automation.md
ahpd automation import morning-standup.automation.md --folder /work/api
```

An import is switched off, so turn it on in a client or set `enabled: true` in the file.
`--vscode` writes the file VS Code reads, without `misfirePolicy: skip`, which VS Code cannot hold.

## Where the schedule fires

The schedule fires only while the daemon runs with `automations: "file"`, the default.
`ahpd service install` keeps the daemon running after a reboot: [RUN.md](../../docs/server/RUN.md).
