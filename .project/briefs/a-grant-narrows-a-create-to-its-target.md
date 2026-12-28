---
title: A grant narrows a create to its target
created: 2026-12-28
refs:
  - git://e4d502eb0 - ahpd main when the facts were checked
  - "[plans/plugin/20261225-0401-a-grant-narrows-to-rows/implemented.md](../plans/plugin/20261225-0401-a-grant-narrows-to-rows/implemented.md) - *Left for later*, line 43, with no `deferred.md`"
  - "[plans/plugin/20261225-0401-a-grant-narrows-to-rows/plan.md](../plans/plugin/20261225-0401-a-grant-narrows-to-rows/plan.md) - *Answers*, line 62: a list-wide operation such as `create` needs an unscoped grant"
---

# A grant narrows a create to its target

**TBC** - to be checked.

A grant now narrows to rows, such as `service:control` on `web*`.
A create has no row yet, so it still needs a grant over the whole list.
An operator who wants a person to make only `staging/*` rows cannot say so.

## What others do

Not researched for this brief.

## What ahpd has today

- **A grant narrows to rows** by a pattern over the row's key.
- **A list-wide operation, such as `create`,** needs an unscoped grant. `<list>:put:*` never covers an unscoped `<list>:put`. Softov approved this on 2026-12-25.
- **The plan's record** leaves create by target for later, and no `deferred.md` holds it.

## Who writes

- **`ahpio/ahpd`**: the grant check in the SDK's lists.

## The change

- A create is checked against the key of the row it would make, so a grant over `staging/*` lets a person create only rows there.

## Open points

1. **Whether create by target is wanted.**
2. **The key before the row exists.** Which field of the input names the key a create is checked against.
