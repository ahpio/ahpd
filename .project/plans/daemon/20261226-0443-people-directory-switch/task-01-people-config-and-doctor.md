---
title: Add people config schema, deprecated users alias, and doctor warning
status: done
depends: []
layer: "packages/server"
refs:
  - "[code://packages/server/src/config.ts#L1120-L1235](../../../../packages/server/src/config.ts#L1120-L1235) - config loading, path anchoring, and RENAMED_KEYS"
  - "[code://packages/server/src/commands/options.ts#L1460-L1505](../../../../packages/server/src/commands/options.ts#L1460-L1505) - configSchema, checkConfig, and optionsFrom"
  - "[code://packages/server/src/doctor.ts#L220-L250](../../../../packages/server/src/doctor.ts#L220-L250) - Config doctor check"
---

## Objective

Add `"people": { "enabled": boolean, "file"?: string }` to `Config` and `configSchema`, anchor `people.file` beside the config file, keep `"users": "<path>"` working as a deprecated alias, and warn in `ahpd doctor`.

## Files

- `UPDATE: packages/server/src/config.ts` - add `PeopleSetting`, normalize `people` and legacy `users`, anchor `people.file` (default `users.json`), refuse both set, and emit rewrite warning.
- `UPDATE: packages/server/src/commands/options.ts` - add `people` to `configSchema` and resolve `Options.users` so CLI `--users` enables people and overrides `people.file`.
- `UPDATE: packages/server/src/doctor.ts` - verify `Config` check surfaces the rewrite suggestion for deprecated `"users"`.
- `UPDATE: packages/server/test/config-check.test.ts` - test `people` enabled/disabled, default `users.json` anchoring, deprecated `users` alias, `--users` override, simultaneous `users` + `people` refusal, and `withoutConnectionToken` refusal.
- `UPDATE: packages/server/test/config-layers.test.ts` - test cross-file `users` + `people` refusal, `$AHPD_CONFIG` anchoring, and startup announcements.
- `UPDATE: packages/server/test/server-secret.test.ts` - test `withoutConnectionToken` refusal with `people.enabled: true` or `--users` and nonempty `people.file` startup.
- `UPDATE: packages/server/test/doctor.test.ts` - verify `ahpd doctor` warns on `"users"` and fails on simultaneous `"users"` and `"people"`.

## Steps

1. Add `PeopleSetting` (`enabled: boolean`, optional `file?: string`) to `Config` in `packages/server/src/config.ts`.
2. Refuse simultaneous `users` and `people` at load in `loadConfig`, naming the files as `RENAMED_KEYS` does.
3. Map deprecated `"users": "<path>"` to `people: { enabled: true, file }` and push a rewrite warning into `LoadedConfig.warnings`.
4. Anchor `people.file` against its config file directory, defaulting to `users.json` beside that file when omitted.
5. Add `people` to `configSchema` in `packages/server/src/commands/options.ts` and resolve `Options.users` so CLI `--users` always enables people and overrides `people.file`.
6. Add unit tests for config loading, path anchoring, `--users` override, conflict refusal, and `ahpd doctor` output.

## Validation

- Run `./node_modules/.bin/vitest run packages/server/test/config-check.test.ts packages/server/test/config-layers.test.ts packages/server/test/server-secret.test.ts packages/server/test/doctor.test.ts` and confirm all tests pass.
- Confirm legacy `"users"` configs load cleanly with a clear `doctor` rewrite hint.
