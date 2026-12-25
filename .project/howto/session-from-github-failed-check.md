---
title: How to start a session from a failed GitHub check
created: 2026-12-25
refs:
  - "[code://docs/plugins/WEBHOOKS.md](../../docs/plugins/WEBHOOKS.md) - the github scheme and match"
  - https://docs.github.com/en/webhooks/webhook-events-and-payloads#workflow_run - the workflow_run event
  - https://docs.github.com/en/webhooks/webhook-events-and-payloads#check_suite - the check_suite event
---

# A session from a failed GitHub check

A CI run fails, and an agent reads the log, finds the cause and pushes a fix or explains it.

| Source | Event | When to use it |
| --- | --- | --- |
| GitHub Actions | `workflow_run`, action `completed`, conclusion `failure` | The checks are GitHub Actions workflows |
| Any CI that reports checks | `check_suite`, action `completed`, conclusion `failure` | The checks come from another app |

## The automation

`~/.config/ahpd/automations/github-fix-ci.md`:

```markdown
---
title: Fix a failed CI run
enabled: true
session:
  provider: claude
  workingDirectories:
    - file:///work/api
_meta:
  ahpd:
    overlap: queue
triggers: []
---

A GitHub Actions run failed. The event payload is this JSON:

{{event.body}}

Read `workflow_run.id`, `workflow_run.name`, `workflow_run.head_branch`, `workflow_run.head_sha` and `workflow_run.html_url`.
Run `gh run view <id> --log-failed` to read the failing steps.
Check out the branch, find the cause and fix it with a commit on that branch.
If the cause is not in the code, such as a flaky test or an expired secret, do not push. Write what you found instead.
```

`overlap: queue` folds failures that arrive during a run into one next run, so a burst of failures on one push does not start ten sessions.

## The connector

`~/.config/ahpd/connectors/github-ci.json`:

```json
{
  "id": "github-ci",
  "adapter": "webhook",
  "owner": "host",
  "config": {
    "automation": "github-fix-ci",
    "auth": "github",
    "secret": { "$secret": "host:connector/github-ci/secret" },
    "match": {
      "headers.x-github-event": "workflow_run",
      "body.action": "completed",
      "body.workflow_run.conclusion": "failure"
    }
  }
}
```

In GitHub, add a webhook to `https://hooks.example.com/plugins/webhook/github-ci`, with the event Workflow runs.

For check suites from other apps, use these `match` values and the event Check suites:

```json
"match": {
  "headers.x-github-event": "check_suite",
  "body.action": "completed",
  "body.check_suite.conclusion": ["failure", "timed_out"]
}
```

To fix only the default branch, add `"body.workflow_run.head_branch": "main"`.

## Continue the same session

To keep one session that learns from every failure, add a target to the automation:

```yaml
target:
  kind: previousSession
```

Each failure is then the next turn of the last run's session.
This fits one repository with one main branch.
For many branches, a new session per failure is clearer.

## A GitLab pipeline

GitLab sends its token in `X-Gitlab-Token`, which is the `header` scheme:

```json
{
  "id": "gitlab-ci",
  "adapter": "webhook",
  "owner": "host",
  "config": {
    "automation": "gitlab-fix-ci",
    "auth": "header",
    "header": "x-gitlab-token",
    "secret": { "$secret": "host:connector/gitlab-ci/secret" },
    "match": {
      "body.object_kind": "pipeline",
      "body.object_attributes.status": "failed"
    }
  }
}
```

## What is missing

- A fix loop guard: a push that fails again starts another run. The limit of 20 runs an hour is the only stop.
  Tell the agent in the prompt to stop after two tries on one branch.
- The idea of a forge plugin that fixes a failed pipeline is in [github-gitlab-and-redmine-are-plugins.md](../ideas/github-gitlab-and-redmine-are-plugins.md).
