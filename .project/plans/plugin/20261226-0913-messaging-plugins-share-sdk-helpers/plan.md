---
title: Messaging plugins share four helpers from the SDK
domain: plugin
status: built
priority: high
created: 2026-12-26
revalidated: 2026-12-26
refs:
  - git://64aee3813 - the commit that holds the Instagram connector brief this plan builds a part of
  - "[code://.project/briefs/an-instagram-connector.md](../../../briefs/an-instagram-connector.md) - *The SDK helpers*, the four parts and who uses them"
  - "[code://packages/sdk/src/plugins/pluginparts.ts#L111-L112](../../../../packages/sdk/src/plugins/pluginparts.ts#L111-L112) - the private `within`, now `isInside`"
  - "[code://packages/webhook/src/auth.ts#L27-L50](../../../../packages/webhook/src/auth.ts#L27-L50) - the webhook plugin's comparison and HMAC, now the SDK's"
  - "[code://packages/whatsapp/src/webhook.ts#L1-L14](../../../../packages/whatsapp/src/webhook.ts#L1-L14) - WhatsApp's signature check, now `verifyHmac`"
  - "[code://packages/sdk/src/access/relay.ts#L154](../../../../packages/sdk/src/access/relay.ts#L154) - the relay proof's comparison, now `safeEqual`"
  - "[code://packages/sdk/src/usage/minute.ts](../../../../packages/sdk/src/usage/minute.ts) - the minute meter, one window length, which the limiter generalizes"
  - "[code://packages/messaging/src/store.ts#L155-L161](../../../../packages/messaging/src/store.ts#L155-L161) - `markSeen`, which never drops an id"
---

## Goal

`@ahpd/sdk` gives a messaging plugin one helper for each of four jobs.
They check a webhook signature, drop a second delivery, keep a model's file path inside a folder and count calls against a vendor's limit.
No helper names a vendor, so the Meta parts stay in each plugin.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `rg "timingSafeEqual" packages/*/src` - the copies in `@ahpd/webhook`, `@ahpd/whatsapp` and the relay.
- `rg "within\(" packages/sdk/src` - one private use, in `pluginparts.ts`.
- `rg "createMinuteMeter" packages` - the meter's users, which keep the calendar minute and are not moved.

### Runtime path

```
plugin route -> verifyHmac(secret, raw body, header) -> seenIds.first(event id) -> ingest
plugin action -> resolveInside(call.files, path) -> readFile or writeFile
plugin client -> limiter.take(key, rules) -> fetch, or refuse with the wait
```

### Gaps

- The SDK exported none of the four parts.
- `markSeen` in `@ahpd/messaging` keeps every id forever.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Only parts with no vendor in them move to the SDK; the Meta parts are copied in each plugin | Softov, 2026-12-26: "vendor specific stay. even if duplicated, not new dependency /meta for now" | 01 |
| `resolveInside` follows links, so a link in the folder that leads out is refused | (defaulted: the only safe answer for a path a model names) | 01 |
| `safeEqual` hashes both sides first, so a length differs in no time either | [code://packages/webhook/src/auth.ts#L27](../../../../packages/webhook/src/auth.ts#L27) | 01 |
| The limiter keeps a sliding window per key and rule, in memory | (defaulted: Meta counts each limit over a sliding window) | 01 |
| The minute meter stays as it is | (defaulted: it sums amounts per calendar minute, which a limit on calls is not) | 01 |
| Moving `markSeen` to `seenIds` is its own change | [code://.project/briefs/an-instagram-connector.md](../../../briefs/an-instagram-connector.md) *The SDK helpers* | - |

## Proposed architecture

- **Data flow** - `seenIds` keeps `{ id: s<hash>, at }` in a record collection the plugin opens, and sweeps old ids at most once a tenth of the keep time.
- **Event flow** - none.
- **State flow** - the limiter is in memory, one list of call times per key and window.
- **Layer responsibilities** - `@ahpd/sdk`: the helpers in `utils/inside.ts`, `utils/hmac.ts`, `utils/seen.ts` and `usage/limiter.ts` · `@ahpd/webhook`, `@ahpd/whatsapp`: use them.
- **Source-of-truth files** - [`code://packages/sdk/src/index.ts`](../../../../packages/sdk/src/index.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - The SDK exports four helpers](task-01-the-sdk-exports-four-helpers.md) | done | - |

## Risks and tradeoffs

- A limiter in memory forgets its counts on a restart - a vendor's own limit still answers its error, which each plugin maps.
- `seenIds` puts one record per event - the sweep keeps the collection to the events of one keep time.

## Resume state

- **Done so far:** task 01, 2026-12-26.
- **Next action:** none. Moving `@ahpd/messaging` to `seenIds` waits in [deferred.md](deferred.md).
- **Watch out for:** a record id is at most 40 characters, which is why the hash is cut to 39 after its `s`.

## Final verification checklist

- [x] `packages/sdk/test/messaging-helpers.test.ts` passes.
- [x] `@ahpd/webhook` and `@ahpd/whatsapp` tests pass on the helpers.
- [x] `pnpm typecheck` and `pnpm build` pass.
