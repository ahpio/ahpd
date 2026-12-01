---
title: A plugin's failure is recorded without its secrets
created: 2026-12-01
refs:
  - git://da2af9b01 - the commit of ahpd the facts were checked at
  - git://3939d48c6 - beorn's fork clears a plugin's `writeOnly` and `secret` option values from an error line, among other changes
  - git://f62d06fd8 - beorn's fork clears those values at every level, not only `error`
  - git://e6dd2d9b5 - beorn's fork writes `plugin-failures.json` beside `daemon.json`, read by `ahpd doctor` and `ahpd status`
  - git://d8b973dfc - beorn's fork clears that file's lines of option values, keyed credentials and `Bearer` values
  - "[code://packages/server/src/plugins.ts#L2178-L2186](../../packages/server/src/plugins.ts#L2178-L2186) - `addAlert` keeps an alert on the plugin's row as it was said"
  - "[code://packages/server/src/plugins.ts#L2420-L2424](../../packages/server/src/plugins.ts#L2420-L2424) - a plugin's own alert goes to its row unchanged"
  - "[code://packages/server/src/plugins.ts#L2450-L2453](../../packages/server/src/plugins.ts#L2450-L2453) - each line of a load goes to the row, the last one an `error` when the plugin did not load"
  - "[code://packages/server/src/pluginschannel.ts#L70-L100](../../packages/server/src/pluginschannel.ts#L70-L100) - `secretsOf` and `loadProblemOf` mask the option values and clear the URLs, when a row is served"
  - "[code://packages/server/src/pluginschannel.ts#L357-L366](../../packages/server/src/pluginschannel.ts#L357-L366) - a served row's `problem` and every alert go through `loadProblemOf`, at every level"
  - "[code://packages/server/src/commands/run.ts#L374-L376](../../packages/server/src/commands/run.ts#L374-L376) - `stamp` writes a line to the log as it is"
  - "[code://packages/server/src/commands/run.ts#L2012](../../packages/server/src/commands/run.ts#L2012) - each problem of the start's load is stamped as it is"
  - "[code://packages/server/src/commands/run.ts#L1981](../../packages/server/src/commands/run.ts#L1981) - each problem of a reload is stamped as it is"
  - "[code://packages/server/src/commands/run.ts#L2404-L2410](../../packages/server/src/commands/run.ts#L2404-L2410) - the start's announcement prints each problem as a `skipped:` line"
  - "[code://packages/server/src/doctor.ts#L295-L355](../../packages/server/src/doctor.ts#L295-L355) - `pluginCheck` describes the configured plugins without loading them"
  - "[code://packages/server/src/commands/status.ts#L28-L40](../../packages/server/src/commands/status.ts#L28-L40) - `ahpd status` prints the daemon's record, with no plugin line"
  - "[code://packages/server/src/config.ts#L794](../../packages/server/src/config.ts#L794) - `daemonPath`, `daemon.json` in the config folder"
  - "[code://packages/server/src/redaction.ts#L84-L90](../../packages/server/src/redaction.ts#L84-L90) - `redactSecretsInText`, which adds a second marker when it clears a URL twice"
---

# A plugin's failure is recorded without its secrets

A plugin that fails says why in free text, and the usual text of a throw repeats what the plugin was handed.
The goal is that no value of a plugin's `writeOnly` or `secret` option reaches a log line, an alert or a record, at any level.
The second goal is that a start that skipped a plugin is kept beside the config.
Then `ahpd doctor` and `ahpd status` say so after the start's own output is gone.

## What others do

- beorn's fork clears each value that a plugin's options schema marks `writeOnly` or `secret` from the line, where the line is made (`git://3939d48c6`).
  A `$secret` reference stays, as it is a name.
  It clears every level, since a warning reaches the log and `ahpd doctor` too (`git://f62d06fd8`).
- beorn's fork writes `plugin-failures.json` beside `daemon.json`, with one entry for each plugin whose row holds an error (`git://e6dd2d9b5`).
  The first load with no failure removes the file, so the file always describes the running process.
  `ahpd doctor` fails on it with the plugin's line, `ahpd status` prints its lines, and a served `status` reports the live load's failures.
- That file's lines are cleared of option values, of keyed credentials such as `token=` and `api_key:`, and of a `Bearer` value (`git://d8b973dfc`).

## What ahpd has today

- A plugin's own alert and each line its load says go to the plugin's row as they were said ([`code://packages/server/src/plugins.ts`](../../packages/server/src/plugins.ts#L2420-L2424), [`code://packages/server/src/plugins.ts`](../../packages/server/src/plugins.ts#L2450-L2453), [`code://packages/server/src/plugins.ts`](../../packages/server/src/plugins.ts#L2178-L2186)).
- A served row masks them.
  `loadProblemOf` replaces each marked option value and clears URLs, for the `problem` and every alert, at every level ([`code://packages/server/src/pluginschannel.ts`](../../packages/server/src/pluginschannel.ts#L70-L100), [`code://packages/server/src/pluginschannel.ts`](../../packages/server/src/pluginschannel.ts#L357-L366)).
- The log does not mask them.
  `stamp` writes each problem of the start's load and of a reload as it is ([`code://packages/server/src/commands/run.ts`](../../packages/server/src/commands/run.ts#L374-L376), [`code://packages/server/src/commands/run.ts`](../../packages/server/src/commands/run.ts#L2012), [`code://packages/server/src/commands/run.ts`](../../packages/server/src/commands/run.ts#L1981)).
- The start's announcement prints each problem as a `skipped:` line, unmasked, to whoever started the daemon ([`code://packages/server/src/commands/run.ts`](../../packages/server/src/commands/run.ts#L2404-L2410)).
  Nothing keeps that line after the start.
- `ahpd doctor` describes the configured plugins without importing them ([`code://packages/server/src/doctor.ts`](../../packages/server/src/doctor.ts#L295-L355)).
  A plugin that fails when it applies still counts as one that loads.
- `ahpd status` prints the daemon's record, and says nothing about plugins ([`code://packages/server/src/commands/status.ts`](../../packages/server/src/commands/status.ts#L28-L40)).
- `daemon.json` is in the config folder ([`code://packages/server/src/config.ts`](../../packages/server/src/config.ts#L794)).
- `redactSecretsInText` adds a second `<redacted>` marker when it clears a URL that is already cleared ([`code://packages/server/src/redaction.ts`](../../packages/server/src/redaction.ts#L84-L90)).
  A line masked where it is made and masked again when served would show two markers.
  [small-host-fixes-from-beorns-fork.md](small-host-fixes-from-beorns-fork.md) fixes the marker.

## Who writes

- beorn's fork carries the four commits, in `plugins.ts`, `install.ts`, `doctor.ts`, `status.ts`, `served.ts`, `run.ts` and a new `pluginfailures.ts`.
  `3939d48c6` also carries an update check and a service identity that are not part of this brief.
- No open PR and no other worktree changes `plugins.ts`, `pluginschannel.ts`, `doctor.ts` or `status.ts`.
- The main checkout `/github/ahpd` holds uncommitted `.project` files only.

## The change

- A plugin's alert and each line of its load are masked where they are made, in `plugins.ts`, with the masking `loadProblemOf` does.
  The log, the row, the announcement and the record then hold one masked text.
- The masking covers every level.
- A start or a reload that skipped a plugin writes the plugin and its masked line to a file in the config folder, beside `daemon.json`.
  A load with no skipped plugin removes the file.
- `ahpd doctor` fails when the file holds a line, and names the plugin and its line.
- `ahpd status` prints each line of the file as `skipped:`, as the start's announcement does.
  A served `status` reports the live load's skipped plugins.

## Questions for the plan

- The plan must ask Softov for the name of the file that records the skipped plugins.
- The plan must ask Softov whether a plugin's own log lines are masked too.
- The plan must ask Softov what `ahpd doctor` says when the daemon is stopped.
