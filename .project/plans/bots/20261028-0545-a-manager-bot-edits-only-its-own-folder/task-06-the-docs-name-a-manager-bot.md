---
title: The docs name a manager bot
status: todo
depends:
  - task-03-claude-and-acp-hold-the-folder.md
  - task-04-pi-and-cofold-hold-the-folder.md
  - task-05-a-managers-commands-run-sandboxed.md
layer: "docs, .project"
refs:
  - "[code://docs/plugins/BOTS.md](../../../../docs/plugins/BOTS.md) - the bot plugin's page"
  - "[code://.project/specs/bots.md](../../../specs/bots.md) - the bots spec"
  - "[code://.project/plans/bots/00-bots.md](../00-bots.md) - the domain reference"
---

## Objective

The docs, the spec and the domain reference say what `folderOnly` does, what a manager may and may not do, and how it delegates.

## Files

- `UPDATE: docs/plugins/BOTS.md` - the template key, the record field, the limit and the sandbox.
- `UPDATE: .project/specs/bots.md` - a scenario "A manager bot edits only its own folder".
- `UPDATE: .project/plans/bots/00-bots.md` - remove the line from *Known gaps*.
- `UPDATE: docs/updates/v0_17.md` - one line, or the next release's file where one exists.

## Steps

1. Write how a template marks a manager, and how an edit clears it.
2. Say that the limit holds in every chat of its talk, and that it delegates with `independent`.
3. Name the backends that hold the limit in every mode.
4. Say that the sandbox starts on, that the talk's owner may turn it off, and what the warning means.
5. Add the scenario to the spec, and remove the gap from the domain reference.
6. Run the prose linter on the `.project` files.

## Validation

- `node tools/test-run.mjs packages/bot` passes, `bot-docs.test.ts` among them.
- The prose linter reports nothing on the `.project` files.

## Resume
