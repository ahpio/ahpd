---
title: A list operation hands its kind the caller
domain: plugin
status: built
priority: high
created: 2026-12-24
revalidated: 2026-12-24
refs:
  - git://4b9c3a9a8 - last commit holding briefs/a-list-operation-hands-its-kind-the-caller.md
  - "[code://packages/sdk/src/types/lists.ts#L189-L308](../../../../packages/sdk/src/types/lists.ts#L189-L308) - `ListKind`, `ListOperation`, `ProcessWork` and `ListProcess`"
  - "[code://packages/sdk/src/lists/channel.ts#L547-L589](../../../../packages/sdk/src/lists/channel.ts#L547-L589) - `run` gets the reader and invokes kinds and added operations"
  - "[code://packages/sdk/src/lists/processes.ts#L103-L231](../../../../packages/sdk/src/lists/processes.ts#L103-L231) - `processesChannel`, `start` and `ServedProcess`"
  - "[code://packages/sdk/src/kinds/operations.ts#L224-L465](../../../../packages/sdk/src/kinds/operations.ts#L224-L465) - `OperationChannel`, `invokeOperation` and `pluginOperationChannels`"
  - "[code://packages/sdk/src/host.ts#L2903](../../../../packages/sdk/src/host.ts#L2903) - served methods receive `reader`, `client` and `owner`"
  - "[code://packages/sdk/src/host/owners.ts#L90-L94](../../../../packages/sdk/src/host/owners.ts#L90-L94) - `ownerFor` produces `user:`, `plugin:` or `root:`"
  - "[code://packages/sdk/src/types/index.ts#L76-L80](../../../../packages/sdk/src/types/index.ts#L76-L80) - list type exports"
---

## Goal

A kind or added operation knows who asked the host to run it.
Every invocation receives the caller the host already checked, and a long process records who started it.
A kind that ignores the extra argument works as before.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `grep -rn "registerKind\|registerOperation\|OperationChannel" packages/` - found all list kinds, added operations and operation channel implementations.
- `grep -rn "\.handle(" packages/sdk/src/` - confirmed `host.ts` passes `ownerFor(connection)` as the fourth argument to `PluginMethod.handle`.

### Runtime path

```
x-ahpd/invokeOperation -> invokeOperation.handle(params, reader, client, owner) -> OperationChannel.run(..., owner) -> listChannel -> kind.invoke / start / stop / added.invoke & processes.start
```

### Gaps

- `invokeOperation.handle` drops the `owner` argument from `host.ts`.
- `OperationChannel.run` accepts `reader` and `client`, with no `owner`.
- `ListKind.invoke`, `ListOperation.invoke`, `ListKind.start` and `ListKind.stop` receive no caller.
- `ProcessWork` and `ListProcess` carry no caller or starter identity.

## Answers

| What | Source | Task |
| --- | --- | --- |
| The optional last `caller` argument is a frozen, narrowed `OperationCaller` (`{ owner?, id?, roles?, memberships?, can? }`) aligned with `OwnerGrants`, carrying no raw `Principal` internals | Softov, 2026-12-23 | 01 |
| Pass `caller` to `ListKind.invoke`, `ListOperation.invoke`, `ListKind.start` and `ListKind.stop` | Softov, 2026-12-23 | 02 |
| Expose `caller` on `ProcessWork` and `startedBy` on `ListProcess` and `ServedProcess` | Softov, 2026-12-23 | 02 |
| Derive `owner` via `ownerOfPrincipal(reader)` when `owner` is omitted, and pass `undefined` when both `reader` and `owner` are absent | (defaulted: keeps direct test calls and anonymous hosts consistent) | 01 |
| Keep `startedBy` in memory on `processesChannel` for host-started processes when the kind omits it on `ListProcess`, while preferring the kind's own `startedBy` | (defaulted: every host-started process shows its starter immediately) | 02 |

## Proposed architecture

- **Data flow** - `host.ts` passes `reader` and `owner` into `invokeOperation.handle`, which forwards `owner` through `OperationChannel.run` into `listChannel`.
- **State flow** - `listChannel` builds `OperationCaller` and hands it to `invoke`, `start`, `stop` and `processes.start`, which stores `startedBy` for host-started processes.
- **Layer responsibilities** - `@ahpd/sdk`: types, operation channel plumbing, list channel, processes channel and tests · `docs`: plugin authoring docs.
- **Source-of-truth files** - [`code://packages/sdk/src/types/lists.ts`](../../../../packages/sdk/src/types/lists.ts), [`code://packages/sdk/src/kinds/operations.ts`](../../../../packages/sdk/src/kinds/operations.ts), [`code://packages/sdk/src/lists/channel.ts`](../../../../packages/sdk/src/lists/channel.ts), [`code://packages/sdk/src/lists/processes.ts`](../../../../packages/sdk/src/lists/processes.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - caller-types-and-operation-channel](task-01-caller-types-and-operation-channel.md) | done | - |
| [02 - pass-caller-to-kinds-and-processes](task-02-pass-caller-to-kinds-and-processes.md) | done | 01 |

## Risks and tradeoffs

- Existing plugins pass three or four arguments to `invoke` - `caller` is the last optional parameter so existing handlers ignore it safely.
- A host without a users directory has neither `reader` nor `owner` - `caller` is `undefined` there, matching `reader` on `ListRows`.

## Resume state

- **Done so far:** both tasks, on 2026-12-24. [implemented.md](implemented.md) holds the checks.
- **Next action:** PR review and merge.
- **Open questions:** none.
- **Watch out for:** keep `packages/sdk` free of runtime third-party imports and keep `ProcessWork` backwards compatible.

## Final verification checklist

- [x] `OperationCaller` reaches `ListKind.invoke`, `ListOperation.invoke`, `ListKind.start`, `ListKind.stop` and `ProcessWork`.
- [x] `ServedProcess` carries `startedBy` for user, plugin and root callers.
- [x] `pnpm boundary`, `pnpm typecheck`, `pnpm test` and `pnpm build` pass.
