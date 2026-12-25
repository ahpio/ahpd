---
title: Generic list row secrets and read-only vault binding check
domain: plugin
status: built
priority: medium
created: 2026-12-25
revalidated: 2026-12-25
requires:
  - plans/vault/20261225-0825-vault-exec-own-secrets-and-offline/plan.md
refs:
  - git://93cc7d834 - ahpd main after PR #806 merged
  - "[code://packages/sdk/src/channels/owners.ts#L100-L646](../../../../packages/sdk/src/channels/owners.ts#L100-L646) - `ownerAllows`, `refuseOwner`, `secretNameOf`, `secretPaths`, `writeOnlyHeld`, `checkedConfig`, `moveSecrets`, and `forgetAll`"
  - "[code://packages/sdk/src/lists/channel.ts#L190-L1030](../../../../packages/sdk/src/lists/channel.ts#L190-L1030) - `listChannel` operation execution and row serving"
  - "[code://packages/sdk/src/kinds/operations.ts#L375-L580](../../../../packages/sdk/src/kinds/operations.ts#L375-L580) - `inputOf` and `invokeOperation`"
  - "[code://packages/sdk/src/types/lists.ts#L220-L320](../../../../packages/sdk/src/types/lists.ts#L220-L320) - `ListKind`"
  - "[code://packages/sdk/src/types/plugin.ts#L1095-L1200](../../../../packages/sdk/src/types/plugin.ts#L1095-L1200) - `PluginHost`"
  - "[code://packages/sdk/src/plugins/validate.ts#L1315-L1390](../../../../packages/sdk/src/plugins/validate.ts#L1315-L1390) - `checkListKind`"
  - "[code://packages/sdk/src/plugins/plugins.ts#L880-L920](../../../../packages/sdk/src/plugins/plugins.ts#L880-L920) - `servedList` call in `foldHostOptions` and `pluginHost`"
  - "[code://packages/server/src/plugins.ts#L1820-L1860](../../../../packages/server/src/plugins.ts#L1820-L1860) - `loadOne` wiring into `pluginHost`"
  - "[code://packages/server/src/commands/run.ts#L1985-L2020](../../../../packages/server/src/commands/run.ts#L1985-L2020) - `holding` load options and `fileVaultBindings`"
  - "[code://.project/briefs/the-host-keeps-a-machines-services.md#L150-L185](../../../../.project/briefs/the-host-keeps-a-machines-services.md#L150-L185) - services record table and secret rules"
---

## Goal

Every plugin list with `secret: true` fields moves secret values into the host vault before `kind.invoke` runs.
Deleting a row removes its own secrets from the vault, leaving shared references untouched.
Kinds can supply dynamic secret paths, pre-create row keys, and shared-reference checks using a read-only `host.vaultBindingAllows` helper scoped to their own lists.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- Read `packages/sdk/src/channels/owners.ts` - confirmed `ownerAllows`, `refuseOwner`, `secretPaths`, `writeOnlyHeld`, `checkedConfig`, `moveSecrets`, and `forgetAll` already support nested properties, maps, arrays, and `fromEnv`.
- Read `packages/sdk/src/kinds/operations.ts` - confirmed `inputOf` validates raw `params.input` before `channel.run`, rejecting `{ $secret }`, `{ fromEnv }`, and kept `""` values unless masked.
- Read `packages/sdk/src/lists/channel.ts`, `packages/sdk/src/plugins/plugins.ts`, and `packages/server/src/commands/run.ts` - confirmed `listChannel` receives no vault getter today and `PluginHost` has no read-only binding check.

### Runtime path

```
x-ahpd/invokeOperation -> channel.checkedInput -> options.check -> listChannel.run -> refuseOwner -> moveSecrets (owners.ts) -> kind.invoke -> commit/rollback -> forgetAll on remove
```

### Gaps

- `owners.ts` limits `SecretRules.subject`, `secretNameOf`, `ownerAllows`, and `refuseOwner` to `SecretSubject` and lacks a custom non-own reference hook or write journal for rollback on failed `invoke`.
- `listChannel` receives no vault getter, never moves or forgets row secrets, and passes raw inputs straight to `kind.invoke`.
- `OperationChannel` lacks `checkedInput`, so `invokeOperation` rejects `{ $secret }`, `{ fromEnv }`, and kept `""` strings on `secret: true` fields.
- `ListKind` lacks `secretPaths`, `mayReference`, and `rowKey`, and `checkListKind` does not validate them.
- `PluginHost` lacks read-only `vaultBindingAllows`, and `packages/server` does not pass `fileVaultBindings.allows` into `loadPlugins`.
- `.project/briefs/the-host-keeps-a-machines-services.md` still describes one mixed `env` field instead of `env` and `plainEnv`, and does not note services' own `fromEnv` and instance-owner limits.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Handle list row secrets generically in `listChannel` by reusing `owners.ts` (`moveSecrets`, `forgetAll`, `secretPaths`), not forking it | Softov, 2026-12-25, chose Option 3A (generic SDK row secrets with kind hooks) over plugin-managed secrets or a forked helper | 01 |
| Generic list-row secrets match connectors (`owners.ts`): keys by instance owner via `secretNameOf`, write checks via `ownerAllows`/`refuseOwner`, and `fromEnv` allowed on host-owned records only | Softov, 2026-12-25, chose "generic list-row secrets match connectors today" over host-only keys and refusing `fromEnv` in the SDK | 01 |
| Services kind enforces its own unit limits (refuses `{ fromEnv }` and secrets on person/team instances) in its own `create`/`update`/`configure`, noted in the services brief | Softov, 2026-12-25, chose "services kind enforces its own unit limits" over SDK-level restrictions | 02 |
| Add read-only `PluginHost.vaultBindingAllows?(label, secret): Promise<boolean>` checking explicit bindings only, restricted to `<list>:<row>` labels whose list the calling plugin registered | Softov, 2026-12-25, chose "calling plugin's own lists only" over allowing any label or a plugin binding write API | 01, 02 |
| Add `ListKind.secretPaths?(record)` called on both the new and the old record, and `ListKind.mayReference?(row, name)` returning `true`, `false`, or a refusal message (refusing all non-own refs when absent) | Softov, 2026-12-25, accepted proposed signatures for `vaultBindingAllows`, `secretPaths`, and `mayReference` | 01 |
| Add `ListKind.rowKey?(input)` so `create` resolves the row key before `moveSecrets`; refuse a create with secrets when absent or empty, and never move secrets after `invoke` | Softov, 2026-12-25, chose the `rowKey?(input)` hook over a fixed key field on every create input | 01 |
| Split service `env` into two fields (`env` for secrets only, `plainEnv` for plain values limited to the plugin's `plainEnv` option names, refusing duplicates) and update the services brief | Softov, 2026-12-25, chose "two fields (`env` and `plainEnv`)" over one mixed `env` map or naming the second field `vars` | 02 |

## Proposed architecture

### Hook signatures

```ts
// packages/sdk/src/types/plugin.ts (PluginHost)
vaultBindingAllows?(label: string, secret: string): Promise<boolean>;

// packages/sdk/src/types/lists.ts (ListKind)
secretPaths?(record: Record<string, unknown>): readonly string[];
mayReference?(
  row: { id: string; instance?: string; record: Record<string, unknown> },
  name: string,
): boolean | string | Promise<boolean | string>;
rowKey?(input: Record<string, unknown>): string | undefined;

// packages/sdk/src/kinds/operations.ts (OperationChannel)
checkedInput?(
  operation: ChannelOperation,
  target: string | undefined,
  input: Record<string, unknown>,
  reader?: Principal,
): Record<string, unknown> | Promise<Record<string, unknown>>;
```

- **Data flow** - `checkedInput` substitutes `HELD` at secret paths for valid `$secret` refs, `fromEnv` refs, and kept `""` values before schema checks.
  `listChannel` enforces `refuseOwner`, runs `moveSecrets` with a journal before `kind.invoke`, restores previous values on throw, and runs `forgetAll` after `remove`.
- **Event flow** - `create` and `update` evaluate all schema and `kind.secretPaths` paths.
  Other targeted operations (such as `configure`) only touch secret paths whose parent object or top-level key is present in `input`.
- **State flow** - Vault names use `secretNameOf(list.name, owner, rowKey, path)` where `owner` is `instance.owner` for owned instances and `'host'` otherwise (`host:<list>/<rowKey>/<path>`).
  `host.vaultBindingAllows` checks that `<list>` in `<list>:<row>` is a list registered by that plugin before querying explicit bindings.
- **Layer responsibilities** - `packages/sdk`: `owners.ts`, `types/lists.ts`, `types/plugin.ts`, `kinds/operations.ts`, `lists/channel.ts`, `plugins/validate.ts`, `plugins/plugins.ts` · `packages/server`: `plugins.ts`, `commands/run.ts` · `.project/briefs`: update services record table and secret rules.
- **Source-of-truth files** - [`code://packages/sdk/src/channels/owners.ts`](../../../../packages/sdk/src/channels/owners.ts), [`code://packages/sdk/src/lists/channel.ts`](../../../../packages/sdk/src/lists/channel.ts), [`code://packages/sdk/src/kinds/operations.ts`](../../../../packages/sdk/src/kinds/operations.ts), [`code://packages/sdk/src/plugins/plugins.ts`](../../../../packages/sdk/src/plugins/plugins.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - SDK row secrets, hooks, and validation](task-01-sdk-row-secrets-and-hooks.md) | done | - |
| [02 - Server binding wiring, brief update, and tests](task-02-server-wiring-brief-and-tests.md) | done | 01 |

## Risks and tradeoffs

- Partial targeted operations omitting `env` or `settings` could wipe secrets if treated as whole-record edits.
  Restrict partial operations to secret paths whose parent container is present in `input`.
- Failed `update` or `create` after `moveSecrets` could corrupt existing secrets or leak orphan keys.
  Journal previous values before writing, defer deletes until `kind.invoke` succeeds, restore on throw, and refuse colliding creates first.
- Broken `secretPaths` hook returning invalid data could leak raw secret strings into `invoke`.
  Fail closed with an error if `secretPaths` throws or returns non-string/invalid paths.

## Resume state

- **Done so far:** Tasks 01 and 02 completed (2026-12-25).
- **Next action:** None; plan is built.
- **Watch out for:** Never pass raw secrets to `kind.invoke`, restore previous vault values on throw, and scope `vaultBindingAllows` to own lists.

## Final verification checklist

- [x] `owners.ts` supports list subjects, `ownerAllows`/`refuseOwner` reuse, custom `allowReference`, and write/delete journaling without changing connector, agent, or tunnel behaviour.
- [x] `listChannel` enforces ownership, moves secrets before `kind.invoke`, restores previous values on throw, supports host `fromEnv`, and forgets own secrets on `remove`.
- [x] `ListKind.secretPaths`, `ListKind.mayReference`, and `ListKind.rowKey` are typed, validated in `checkListKind`, and enforced in `listChannel`.
- [x] `PluginHost.vaultBindingAllows` is read-only, checks explicit `vault.bindings.json` entries only for lists registered by the calling plugin, and is wired in `packages/server`.
- [x] `.project/briefs/the-host-keeps-a-machines-services.md` records `env` + `plainEnv` and services' own `fromEnv` / instance-owner limits, and all tests and builds pass.
