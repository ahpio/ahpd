---
title: A WhatsApp or Instagram connector shows its account
domain: plugin
status: built
priority: medium
created: 2026-12-26
revalidated: 2026-12-26
requires:
  - plans/plugin/20261226-0913-an-instagram-account-is-a-connector/plan.md
refs:
  - "[code://packages/sdk/src/plugins/view.ts](../../../../packages/sdk/src/plugins/view.ts) - the view check: the surfaces and the kinds a client draws"
  - "[code://packages/sdk/src/plugins/views.ts](../../../../packages/sdk/src/plugins/views.ts) - a record's views by surface, which a capability names"
  - "[code://packages/whatsapp/src/views.ts](../../../../packages/whatsapp/src/views.ts) - the Webhook activity view, the shape the account view copies"
  - "[code://packages/instagram/src/adapter.ts](../../../../packages/instagram/src/adapter.ts) - `get_account`, the fields each setup reads"
  - "[code://packages/whatsapp/src/graph.ts](../../../../packages/whatsapp/src/graph.ts) - `getProfile` and `getPhoneNumber`, the fields the account view reads"
  - "[code://.project/research/instagram-platform-capabilities.md](../../../research/instagram-platform-capabilities.md) - what each Instagram setup serves, and what was verified live"
  - https://a2ui.org/ - A2UI, whose `Image` component and its variants the new kind copies
---

## Goal

A WhatsApp or Instagram connector shows the account it serves on a view of its own, beside Webhook activity.
The view holds the picture, the name and what Meta says of the account.
A person sees at a glance which account a connector is, without calling a tool.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `rg "VIEW_SURFACES" packages` - `main` was the one surface, for a plugin's page and for a record alike.
- `rg "VIEW_KINDS" packages` - no kind drew a picture.
- `rg "registerRoute" packages/sdk/src/types/plugin.ts` - a plugin route has no credential in front of it and is not told who calls.

### Runtime path

```
open / check / 6 h timer -> AccountViews.refresh -> Graph read + CDN picture -> ViewHandle.setViewData('/', data, 'account') -> connector row `views.account` -> client
```

### Gaps

- A record could show one view only, on `main`, so the account could not have a view of its own.
- A view could not show a picture.
- A plugin route cannot tell who calls it, so it cannot serve the picture only to whoever may read the connector.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Each connector shows its account: the picture and the name, on a view of its own | Softov, 2026-12-26: "some profile information about the account onto the connector, whatsapp and instagram, profile picture, account name, to put onto view its own view." | 01 |
| A record has a second surface, `account`, beside `main`, and a plugin's page keeps `main` alone | Softov, 2026-11-06: "It was suppose to be a plan to register a 'main' view initially. with space to register more in the future." | 01 |
| A view draws a picture with an `Image` kind, A2UI's: `url`, `variant`, `label` | (defaulted: the smallest generic kind, named as A2UI names it) | 01 |
| The picture is a `data:` URL in the view's data, at most 40 KiB, and no route serves it | (defaulted: the most closed choice; the view is gated as the connector's row, and a plugin route cannot tell who calls) | 01 |
| A value shows as Meta sent it, and a field Meta did not send is left out of the data | Softov's rule, as the coordinator relayed it on 2026-12-26: "a view shows what the source sent" | 01 |
| The profile is read on open, after each check and every 6 hours, in memory only, and the open never waits for it | (defaulted: the token refresh's own 6-hour period) | 01 |
| A failed read is a line on the view, which keeps what Meta sent before | (defaulted: a read is not the connector's state) | 01 |
| On Instagram, a read Meta refuses is asked again without `biography` and `website` | (defaulted: omit a field Meta does not serve rather than fail) | 01 |

## Proposed architecture

- **Data flow** - each plugin's `profile.ts` reads Meta, fetches the picture with no token, and writes the whole data model with `setViewData('/', ..., 'account')`.
- **State flow** - the profile lives in the plugin's memory and in the connector's row, and goes when the connector closes.
- **Layer responsibilities** - sdk: the `account` surface and the `Image` kind · whatsapp, instagram: the view, the reads and the schedule.
- **Source-of-truth files** - [`code://packages/sdk/src/plugins/view.ts`](../../../../packages/sdk/src/plugins/view.ts), [`code://packages/instagram/src/profile.ts`](../../../../packages/instagram/src/profile.ts), [`code://packages/whatsapp/src/profile.ts`](../../../../packages/whatsapp/src/profile.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - the account view](task-01-the-account-view.md) | done | - |

## Risks and tradeoffs

- A WhatsApp picture can pass 40 KiB, and then the view names its size and shows none. A gated read on the connectors channel would lift the limit, as [deferred.md](deferred.md) says.
- The field names not seen live are checks in [connector-account-view-checks.md](../../../pending/connector-account-view-checks.md).

## Resume state

- **Done so far:** task 01, 2026-12-26.
- **Next action:** the live checks in [connector-account-view-checks.md](../../../pending/connector-account-view-checks.md).
- **Open questions:**
  1. Should a gated read on the connectors channel serve a picture past 40 KiB? - proposed: yes, if live pictures pass the limit.
- **Watch out for:** ahpw draws only `views.main` until it learns `account` and `Image`.

## Final verification checklist

- [x] `pnpm typecheck` and `pnpm build` pass.
- [x] The account view tests pass on a fake Graph API for each setup.
- [ ] The live checks pass.
