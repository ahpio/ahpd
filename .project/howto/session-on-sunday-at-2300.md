---
title: How to run a session on Sunday at 23:00
created: 2026-12-25
refs:
  - "[code://docs/sdk/AUTOMATIONS.md](../../docs/sdk/AUTOMATIONS.md) - the schedule trigger and the cron rules"
  - "[code://packages/sdk/src/automations/cron.ts](../../packages/sdk/src/automations/cron.ts) - the cron parser"
---

# A session on Sunday at 23:00

Once a week, while nobody works, an agent does a long job: updates the dependencies, cleans old branches, or writes the weekly report.
The setup is the one in [session-on-weekdays-at-0830.md](session-on-weekdays-at-0830.md), with another expression.

## The file

`~/.config/ahpd/automations/weekly-maintenance.md`:

```markdown
---
title: Weekly maintenance
enabled: true
session:
  provider: claude
  workingDirectories:
    - file:///work/api
_meta:
  ahpd:
    overlap: skip
triggers:
  - id: t1
    kind: schedule
    title: Sunday at 23:00
    schedule:
      expression: 0 23 * * 0
      timeZone: Europe/Lisbon
---

Do the weekly maintenance of this repository, on a new branch named `maintenance/<date>`:

1. Update the dependencies with patch and minor releases, and run the tests.
2. Delete the local branches already merged into `main`.
3. Open one pull request with what changed, and list what you did not update and why.
```

## The fields

| Field | Value | Why |
| --- | --- | --- |
| `expression` | `0 23 * * 0` | Minute 0, hour 23, Sunday. `7` and `sun` are Sunday too |
| `timeZone` | An IANA zone | 23:00 on the clock of that zone, also across daylight saving time |
| `misfirePolicy` | Left out, so `runOnce` | A daemon that was off on Sunday night runs the job once when it starts |
| `overlap` | `skip` | A job that runs past the next Sunday is not queued behind itself |

## The cron rule that surprises

When both day fields are set, a time matches when either one does, which is cron's own rule.
`0 23 1 * 0` runs on every Sunday and on the first of every month, not only on a Sunday that is the first.
For the last Sunday of a month, keep `0 23 * * 0`.
The prompt then tells the agent to stop when the next Sunday is in the same month.

## Other weekly times

| When | Expression |
| --- | --- |
| Friday at 18:00 | `0 18 * * 5` |
| Saturday and Sunday at 06:00 | `0 6 * * 6,0` |
| Every second hour on Sunday | `0 */2 * * 0` |
| The first day of each month at 00:30 | `30 0 1 * *` |

## New session or the same one

A weekly job usually wants a new session, the default, so each week's work is a session of its own with its own diff.
`target: { kind: previousSession }` keeps one session, so the agent can compare with last week.
That session's context grows every week until the agent compacts it.
