---
title: The docs name the private session
status: todo
depends:
  - task-04-a-finished-session-wakes-its-back.md
  - task-05-an-automation-run-wakes-the-bot.md
layer: "docs, .project"
refs:
  - "[code://docs/plugins/BOTS.md](../../../../docs/plugins/BOTS.md) - the bot plugin's page"
  - "[code://.project/specs/bots.md](../../../specs/bots.md) - the bots spec"
  - "[code://.project/plans/bots/00-bots.md](../00-bots.md) - the domain reference, whose glossary names the private session and the wake"
---

## Objective

The docs, the spec and the domain reference say what the private session is, which wakes reach it, and where the templates are.

## Files

- `UPDATE: docs/plugins/BOTS.md` - the private session, the two wakes and the templates.
- `UPDATE: .project/specs/bots.md` - scenarios "A bot's private session", "A finished session wakes its Back" and "An automation wakes a bot".
- `UPDATE: .project/plans/bots/00-bots.md` - the runtime path and the known gaps.
- `UPDATE: docs/updates/v0_17.md` - one line, or the next release's file where one exists.

## Steps

1. Write the private session, its row and its `auto` mode in `docs/plugins/BOTS.md`.
2. Write each template's words and where a person edits it.
3. Add the three scenarios to the spec.
4. Remove the private session's line from the domain's *Known gaps*.
5. Run the prose linter on the spec and the domain reference.

## Validation

- `node tools/test-run.mjs packages/bot` passes, `bot-docs.test.ts` among them.
- The prose linter reports nothing on the two `.project` files.

## Resume
