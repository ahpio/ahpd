---
title: Fix systemd WorkingDirectory unescaped specifier handling
status: done
depends: []
layer: "services systemd"
refs:
  - "[code://packages/services/src/systemd/units.ts#L280-L435](../../../../packages/services/src/systemd/units.ts#L280-L435) - WorkingDirectory parse and render"
  - "[code://packages/services/src/systemd/sidecar.ts#L50-L135](../../../../packages/services/src/systemd/sidecar.ts#L50-L135) - drift classification"
  - "[code://packages/services/src/systemd/index.ts#L100-L260](../../../../packages/services/src/systemd/index.ts#L100-L260) - writeRow and acceptDrift"
  - "[code://packages/services/test/services-systemd.test.ts](../../../../packages/services/test/services-systemd.test.ts) - systemd unit tests"
---

## Objective

Prevent ahpd from silently rewriting a hand-edited systemd specifier (such as `%h`) in `WorkingDirectory=` into a literal `%%h`, following Softov's answer to Open Question 1.

## Files

- `UPDATE: packages/services/src/systemd/units.ts` - detect unescaped specifiers in `WorkingDirectory=` and apply the chosen handling on render.
- `UPDATE: packages/services/src/systemd/sidecar.ts` - classify unescaped specifier drift under `service:command` as chosen.
- `UPDATE: packages/services/src/systemd/index.ts` - wire any preserved raw `WorkingDirectory=` state through `writeRow` and `acceptDrift`.
- `UPDATE: packages/services/test/services-systemd.test.ts` - add tests covering hand-edited `WorkingDirectory=%h/app` drift, accept, and subsequent `configure` saves.

## Steps

1. Detect unescaped `%<char>` specifiers in `WorkingDirectory=` inside `parseServiceUnit` in `packages/services/src/systemd/units.ts`.
2. Update drift classification in `packages/services/src/systemd/sidecar.ts` and rendering in `units.ts` to match Softov's answer to Open Question 1.
3. Add tests in `packages/services/test/services-systemd.test.ts` confirming `WorkingDirectory=%h/app` never gets silently corrupted.
4. Commit this follow-up as Commit 1 on the PR 2 branch.

## Validation

- Run `vitest run packages/services/test/services-systemd.test.ts`.
- Run `tsc -p packages/services`.

## Resume

Done in commit `b8adfcaaa`.
Flagged unescaped `WorkingDirectory=` specifiers as `unclassified` drift (`service:command`), preserved raw `WorkingDirectory=` on untouched edits, escaped explicit `cwd` changes, and added tests.
