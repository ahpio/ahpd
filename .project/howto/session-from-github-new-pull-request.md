---
title: How to start a session from a new GitHub pull request
created: 2026-12-25
refs:
  - "[code://docs/plugins/WEBHOOKS.md](../../docs/plugins/WEBHOOKS.md) - the github scheme, match, and the bot thread"
  - https://docs.github.com/en/webhooks/webhook-events-and-payloads#pull_request - the pull_request event and its actions
---

# A session from a new GitHub pull request

A pull request is opened, or gets new commits, and an agent reviews it.
The setup is the one in [session-from-github-new-issue.md](session-from-github-new-issue.md), with another event.

| Way | New session | Continue the session |
| --- | --- | --- |
| A webhook to an automation | One per event | No |
| A GitHub Action to a bot, `thread` = the pull request | One chat per pull request | Yes. A new push adds a turn to the same review |

## Way 1: a webhook starts a review automation

`~/.config/ahpd/automations/github-pr-review.md`:

```markdown
---
title: Review a pull request
enabled: true
session:
  provider: claude
  workingDirectories:
    - file:///work/api
_meta:
  ahpd:
    overlap: parallel
triggers: []
---

A GitHub pull request was opened or updated. The event payload is this JSON:

{{event.body}}

Read `pull_request.number`, `pull_request.head.ref`, `pull_request.base.ref` and `repository.full_name`.
Fetch the branch, read the diff against the base and review it for bugs, missing tests and unclear names.
Post the review with `gh pr review <number> --comment --body-file <file>`.
```

`~/.config/ahpd/connectors/github-prs.json`:

```json
{
  "id": "github-prs",
  "adapter": "webhook",
  "owner": "host",
  "config": {
    "automation": "github-pr-review",
    "auth": "github",
    "secret": { "$secret": "host:connector/github-prs/secret" },
    "match": {
      "headers.x-github-event": "pull_request",
      "body.action": ["opened", "reopened", "synchronize", "ready_for_review"]
    }
  }
}
```

In GitHub, add a webhook to `https://hooks.example.com/plugins/webhook/github-prs`, content type `application/json`, with the event Pull requests.

To skip drafts, add `"body.pull_request.draft": "false"` to `match`.
A `match` value is always a string or a list of strings, and the call's value is compared as text.
To review only pull requests into `main`, add `"body.pull_request.base.ref": "main"`.

## Way 2: one review chat per pull request

Use the bot connector of [session-from-github-new-issue.md](session-from-github-new-issue.md#way-2-a-github-action-talks-to-a-bot-one-chat-per-issue), and this workflow:

```yaml
name: ahpd review
on:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review]
jobs:
  send:
    runs-on: ubuntu-latest
    steps:
      - name: Send the pull request to the bot
        env:
          TOKEN: ${{ secrets.AHPD_HOOK_TOKEN }}
          REPO: ${{ github.repository }}
          NUMBER: ${{ github.event.pull_request.number }}
          ACTION: ${{ github.event.action }}
          HEAD: ${{ github.event.pull_request.head.sha }}
          URL: ${{ github.event.pull_request.html_url }}
        run: |
          jq -n --arg thread "$REPO#pr-$NUMBER" \
                --arg text "Pull request $URL was $ACTION. Head is $HEAD. Review what changed since your last review." \
                '{thread: $thread, text: $text}' |
          curl -sf -X POST https://hooks.example.com/plugins/webhook/github-bot \
            -H "Authorization: Bearer $TOKEN" \
            -H 'content-type: application/json' --data @-
```

The first push opens the chat.
Each later push is one more turn in it, so the bot remembers its last review.

A pull request from a fork gets no repository secrets in `pull_request`, so this workflow does not run for one.
Way 1 works for forks, because GitHub signs the webhook itself.

## What is missing

- A pull request payload is large, and the run reads all of it as `{{event.body}}`.
- The review is posted with `gh` or the GitHub MCP server, so the session needs a GitHub token.
- The host has a pull request artifact for the sessions it opens, but no trigger reads GitHub reviews or comments back into a session.
