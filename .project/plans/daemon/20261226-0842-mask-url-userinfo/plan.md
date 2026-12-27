---
title: Mask URL userinfo in served config reads and preserve it on write
domain: daemon
status: built
priority: high
created: 2026-12-26
revalidated: 2026-12-26
requires:
  - plans/daemon/20261226-0556-unified-config-write/plan.md
refs:
  - "[code://packages/server/src/commands/config.ts#L30-L45](../../../../packages/server/src/commands/config.ts#L30-L45) - existing USERINFO regex and withoutUserinfoIn helper used for plugins"
  - "[code://packages/server/src/rootconfig.ts#L200-L245](../../../../packages/server/src/rootconfig.ts#L200-L245) - servedKeyValue and servedDaemonValues shared by HTTP and WS"
  - "[code://packages/server/src/rootconfig.ts#L500-L565](../../../../packages/server/src/rootconfig.ts#L500-L565) - writeDaemonConfig merge handling for mcpServers and shellEnv"
  - "[code://packages/server/src/commands/options.ts#L669-L674](../../../../packages/server/src/commands/options.ts#L669-L674) - mcpServersField schema description"
  - "[code://packages/server/test/config-write-parity.test.ts](../../../../packages/server/test/config-write-parity.test.ts) - HTTP and WS read/write parity and replace: true tests"
---

## Goal

Mask HTTP URL userinfo (`username:password@`) as `<set>@` on served reads of `pluginMarketplaces`, `mcpServers.<name>.url`, and `issuer` across both HTTP `GET /config` and WebSocket root state.
Preserve stored credentials on write when a client sends back a URL with `<set>` userinfo, while keeping query strings and `mcpServers.<name>.args` visible.
Warn in the `mcpServers` field description never to put secrets in `args`.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `grep -n -C 8 "mcpServersField" packages/server/src/commands/options.ts` - located the `mcpServers` schema description to add the `args` warning sentence.
- Inspected `withoutUserinfoIn` in `packages/server/src/commands/config.ts` - confirmed it uses `/([a-zA-Z][\w+.-]*:\/\/)[^/@\s]+@/gu`, which also matches `@` inside a query or fragment when no `/` precedes `?` or `#` (`https://host?email=a@b.com`).

### Runtime path

```
config.json (pluginMarketplaces, mcpServers.<name>.url, issuer)
  -> servedKeyValue masks URL userinfo via withoutUserinfoIn -> HTTP GET /config and WS rootConfig.values()
  -> writeDaemonConfig restores stored userinfo for <set>@ URLs on matching stored entries -> checkConfig + writeEntry
  -> unserved local `ahpd config` reads loadConfig() directly without masking
```

### Gaps

- `servedKeyValue` in `packages/server/src/rootconfig.ts` does not mask userinfo in `pluginMarketplaces`, `mcpServers.<name>.url`, or `issuer`.
- `writeDaemonConfig` does not restore stored URL userinfo when a write sends back `<set>@`, so saving a form would overwrite real credentials with literal `<set>@`.
- `USERINFO` in `packages/server/src/commands/config.ts` stops at `/` and whitespace but not at `?` or `#`, risking false matches on query parameters containing `@`.
- `mcpServersField.description` in `packages/server/src/commands/options.ts` does not warn against putting secrets in `args`.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Mask URL userinfo only as `<set>@` on served reads (`pluginMarketplaces`, `mcpServers.<name>.url`, `issuer`) for both HTTP and WS (root included); keep query strings visible; preserve stored userinfo on write when `<set>@` is sent back | Softov, 2026-12-26, chose "mask URL userinfo only" over also masking the query and over leaving URLs as is | 01, 02 |
| Leave `mcpServers.<name>.args` visible and add one sentence to `mcpServers` description warning never to put a secret in `args` and to use `env` or `{"$secret": "<name>"}` | Softov, 2026-12-26, chose "leave mcpServers.<name>.args visible with schema warning" over masking args | 01, 02 |
| A `<set>@` URL restores stored userinfo on exact masked match or when scheme, host, and port match exactly one stored URL; cross-origin, unmatched, and ambiguous matches are refused and literal `<set>` is never written | Softov, 2026-12-26, chose "1A: exact or unique same-origin match" over 1B | 01, 02 |

## Proposed architecture

- **Data flow** - Tighten `USERINFO` in `packages/server/src/commands/config.ts` to `/([a-zA-Z][\w+.-]*:\/\/)[^/?#@\s]+@/gu` so authority userinfo is masked without matching `@` in query strings or fragments.
  In `servedKeyValue` (`packages/server/src/rootconfig.ts`), reuse `withoutUserinfoIn` on `issuer`, every string entry of `pluginMarketplaces`, and `mcpServers.<name>.url` (alongside existing `env` and `headers` masking).
- **Event flow** - On write inside `writeDaemonConfig`, resolve any URL carrying `<set>@` userinfo before calling `checkConfig`:
  - `issuer`: restore stored `issuer` on exact masked match or same origin (`scheme://host[:port]`); refuse cross-origin or unmatched `<set>@`.
  - `mcpServers.<name>.url`: restore stored `before.url` for that server entry using the same rule, in both `merged` and `replaced` modes.
  - `pluginMarketplaces`: match each `<set>@` element by exact masked string first (same index tie-breaker), then by unique same-origin entry; refuse unmatched or ambiguous `<set>@`.
- **State flow** - WS `rootFor` holds the masked view, so `actions.ts` treats echoed masked URLs as unchanged during `replace: true`.
  Unserved local `ahpd config` reads `loadConfig()` directly and still shows unmasked URLs.
- **Layer responsibilities** - `packages/server`: `USERINFO` regex tightening, `servedKeyValue` URL masking, `writeDaemonConfig` URL restoration, `mcpServersField` description, and parity tests.
- **Source-of-truth files** - [`code://packages/server/src/commands/config.ts`](../../../../packages/server/src/commands/config.ts), [`code://packages/server/src/rootconfig.ts`](../../../../packages/server/src/rootconfig.ts), and [`code://packages/server/src/commands/options.ts`](../../../../packages/server/src/commands/options.ts).

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - Mask URL userinfo on read, restore on write, and update schema note](task-01-mask-and-restore-url-userinfo.md) | done | - |
| [02 - Read/write parity, replace: true, and local CLI tests](task-02-parity-and-replace-tests.md) | done | 01 |

## Risks and tradeoffs

- **Cross-origin credential leak on `<set>@` write** - Copying stored userinfo blindly onto any `<set>@` URL would send secrets to another host.
  Matching exact masked URLs first and allowing fallback only on the same origin (`scheme://host[:port]`) prevents leaks and refuses unmatched `<set>@` values.
- **Reordering or deleting entries in `pluginMarketplaces`** - Matching only by array index would break or swap credentials when an entry is deleted or reordered.
  Matching by exact masked string (with same-index tie-breaker) keeps each entry's credentials attached to its own URL.

## Resume state

- **Done so far:** Both tasks built and verified; see [implemented.md](implemented.md).
- **Next action:** Open PR and verify CI is green.
- **Watch out for:** Do not mask query strings or `mcpServers.<name>.args`; never write literal `<set>` to disk.

## Final verification checklist

- [x] `pluginMarketplaces`, `mcpServers.<name>.url`, and `issuer` mask userinfo as `<set>@` on HTTP and WS while keeping query strings and `args` visible.
- [x] Writing back a URL with `<set>@` userinfo preserves the stored username and password; any other URL replaces it; unmatched or cross-origin `<set>@` is refused.
- [x] `mcpServers` schema description warns never to put secrets in `args` and to use `env` or `{"$secret": "<name>"}`.
- [x] Read parity test covers `pluginMarketplaces`, `mcpServers` (`url`, `args`, `env`, `headers`), and `issuer` on HTTP and WS for root and non-root.
- [x] Non-root `replace: true` echoing masked URLs counts as unchanged and succeeds without altering stored credentials.
- [x] Unserved local `ahpd config` still shows raw unmasked URLs.
- [x] Full build, typecheck, tests, and CI pass.
