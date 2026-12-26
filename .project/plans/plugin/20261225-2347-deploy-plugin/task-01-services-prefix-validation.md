---
title: Validate systemd and launchd prefixes at load
status: done
depends: []
layer: "packages/services"
refs:
  - "[code://packages/services/src/plugin.ts#L160-L200](../../../../packages/services/src/plugin.ts#L160-L200) - reads systemd.prefix and launchd.labelPrefix during apply"
  - "[code://packages/services/src/systemd/index.ts#L120-L165](../../../../packages/services/src/systemd/index.ts#L120-L165) - createSystemdKind option handling"
  - "[code://packages/services/src/launchd/index.ts#L120-L165](../../../../packages/services/src/launchd/index.ts#L120-L165) - createLaunchdKind option handling"
  - "[code://packages/services/package.json#L130-L176](../../../../packages/services/package.json#L130-L176) - manifest optionsSchema for prefix options"
---

## Objective

Reject any `systemd.prefix` or `launchd.labelPrefix` containing `/`, `\`, `..`, whitespace, control characters, or empty strings at plugin load and kind creation.
Invalid prefixes produce a clear plugin problem before any unit or plist path is built.

## Files

- `UPDATE: packages/services/package.json:130-176` - add `minLength: 1` and safe filename `pattern` to `systemd.prefix` and `launchd.labelPrefix`.
- `UPDATE: packages/services/src/core/policy.ts` - export `validateSafePrefix(value, optionName)` rejecting empty strings, `/`, `\`, `..`, whitespace, and ASCII control chars.
- `UPDATE: packages/services/src/plugin.ts:155-205` - validate configured `systemd.prefix` and `launchd.labelPrefix` unconditionally during `apply()` before registering kinds.
- `UPDATE: packages/services/src/systemd/index.ts:120-165` - validate `prefix` inside `createSystemdKind`.
- `UPDATE: packages/services/src/launchd/index.ts:120-165` - validate `labelPrefix` inside `createLaunchdKind`.
- `UPDATE: packages/services/test/systemd.test.ts` - add tests refusing invalid `systemd.prefix` values and verifying safe defaults.
- `UPDATE: packages/services/test/launchd.test.ts` - add tests refusing invalid `launchd.labelPrefix` values and verifying safe defaults.
- `UPDATE: packages/server/test/plugin-load.test.ts` - verify `loadPlugins` reports a clear plugin problem when `@ahpd/services` receives a bad prefix.

## Steps

1. Add `validateSafePrefix(value, optionName)` in `packages/services/src/core/policy.ts` rejecting empty, `/`, `\`, `..`, whitespace, and control chars.
2. Add `minLength: 1` and matching `pattern` to `systemd.prefix` and `launchd.labelPrefix` in `packages/services/package.json`.
3. Call `validateSafePrefix` for both configured prefixes in `packages/services/src/plugin.ts`, even when a kind is inactive on this OS.
4. Call `validateSafePrefix` inside `createSystemdKind` and `createLaunchdKind` so direct callers receive the same protection.
5. Add unit tests for `/`, `\`, `..`, spaces, tabs, newlines, NUL, and empty string in both prefix options.
6. Add a `loadPlugins` test confirming a bad prefix produces a clear plugin problem and loads no broken kind.

## Validation

- Run `vitest` on `packages/services/test/systemd.test.ts`, `packages/services/test/launchd.test.ts`, and `packages/server/test/plugin-load.test.ts`.
- Confirm all bad prefixes fail with clear messages naming the option and default prefixes pass.
- Commit this task as Commit 1 before starting `@ahpd/deploy`.

## Resume
