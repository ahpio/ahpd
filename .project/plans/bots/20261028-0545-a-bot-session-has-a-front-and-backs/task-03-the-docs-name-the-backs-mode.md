---
title: The docs name the Back's mode
status: todo
depends:
  - task-02-a-back-starts-in-the-bots-mode.md
layer: "docs, .project"
refs:
  - "[code://docs/plugins/BOTS.md](../../../../docs/plugins/BOTS.md) - the bot plugin's page, with its options"
  - "[code://.project/specs/bots.md](../../../specs/bots.md) - the bots spec"
  - "[code://docs/sdk/SESSIONS.md](../../../../docs/sdk/SESSIONS.md) - the sessions page, which says what a chat's config change reaches"
  - "[code://docs/updates/v0_17.md](../../../../docs/updates/v0_17.md) - the newest release notes"
---

## Objective

The docs and the spec say where a Back's mode comes from, and what `auto` gives away in a private session. They say that the person and the plugin change a running Back's config.

## Files

- `UPDATE: docs/plugins/BOTS.md` - the field `permissionMode` and the option of the same name.
- `UPDATE: docs/sdk/SESSIONS.md` - a chat a plugin started takes a config change and shows in the chat summary.
- `UPDATE: .project/specs/bots.md` - scenarios "The mode of a Back" and "A person changes a Back's config".
- `UPDATE: docs/updates/v0_17.md` - one line on the mode, or the next release's file where one exists.

## Steps

1. Write the order: the bot's mode, the option, then `auto` only where no person watches.
2. Say that a mode the harness does not offer is not passed.
3. Say that a mode edit reaches a running Back at its next message, and that a person's own change stays.
4. Add the scenario to the spec, and the release line.
5. Run the prose linter on the spec.

## Validation

- `node tools/test-run.mjs packages/bot` passes, `bot-docs.test.ts` among them.
- The prose linter reports nothing on the spec.

## Resume
