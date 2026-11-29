---
title: An update asks for the new grants
status: todo
depends: [task-01-a-landed-version-that-cannot-load-goes-back.md]
layer: "server"
refs:
  - git://86b6953a3 - beorn's fork: the lines that name asked and unused grants
  - "[code://packages/server/src/install.ts#L875-L905](../../../../packages/server/src/install.ts#L875-L905) - the install's consent, `asksOf` and `addPluginGrants`"
  - "[code://packages/server/src/commands/plugin.ts#L335-L380](../../../../packages/server/src/commands/plugin.ts#L335-L380) - `ahpd plugin update`"
---

## Objective

An update names each grant the new version asks that the entry lacks.
It also names each grant the entry holds that the new version no longer asks.
At a terminal it asks to grant the new ones, and writes them only on `--grant` or a yes.

## Files

- `UPDATE: packages/server/src/install.ts:978-1084` - the asked and unused grants of each moved package, and the consent.
- `UPDATE: packages/server/src/install.ts:924` - `UpdateOptions` takes `grant`, `confirm` and `report`, as `InstallOptions` does.
- `UPDATE: packages/server/src/commands/plugin.ts:335-380` - the `--grant` flag on update, and a terminal prompt only where a person can answer.
- `UPDATE: packages/server/test/plugin-install.test.ts` - the consent cases.
- `UPDATE: packages/server/test/server-cli-verbs.test.ts` - a `--json` update asks nothing.
- `UPDATE: docs/plugins/PLUGINS.md` - the update section says what it asks.
- `UPDATE: docs/server/PLUGINS.md` - `ahpd plugin update <name> --grant` in the CLI table.
- `UPDATE: docs/updates/v0_16.md` - one line for the plan in the newest section, under Plugins.

## Steps

1. Compare each moved package's `grants` with its entry's `grants`.
2. Print `<name> now asks for <grants>` for each grant the entry lacks, before anything asks.
3. Print `<name> no longer asks for <grants>` for each grant the entry holds that the new version does not ask, and remove none.
4. Write the asked grants into the entry on `--grant`, or on a yes at a terminal, with `addPluginGrants`.
5. Ask nothing on a pipe, with `--json`, served, or when the entry already holds every asked grant.
6. Put the asked, unused, consented and granted lists in the JSON answer, as the install's `grants` block.
7. Add the cases, the docs lines and the notes line.

## Validation

- `plugin-install.test.ts`: an update to a version that asks one more grant prints it, and a yes writes it.
- `plugin-install.test.ts`: a no writes nothing, and an unused grant stays in the entry.
- `server-cli-verbs.test.ts`: a `--json` update asks nothing and writes nothing.
- The server suite passes through the test queue.

## Resume
