---
title: The relay proof leaves the approver check and the limits
created: 2026-12-28
refs:
  - git://e4d502eb0 - ahpd main when the facts were checked
  - "[plans/plugin/20261224-0219-a-plugin-relays-the-person-it-acts-for/implemented.md](../plans/plugin/20261224-0219-a-plugin-relays-the-person-it-acts-for/implemented.md) - *Left for later*, lines 44-45, with no `deferred.md`"
  - "[briefs/tool-policy.md](tool-policy.md) - the bot checks the approver rule before it relays, lines 62 and 96"
  - "[code://packages/sdk/src/types/policies.ts#L85](../../packages/sdk/src/types/policies.ts#L85) - `PolicyLimit`"
---

# The relay proof leaves the approver check and the limits

**TBC** - to be checked.

The relay plan built a proof that a plugin acts for a person.
Its record leaves two things for later, and no `deferred.md` holds them.
This brief keeps them until Softov checks whether each is still wanted.

## What others do

Not researched for this brief.

## What ahpd has today

- **The relay proof is built.** A plugin passes `ahpd.actsForProof` or a `dlg_` delegation, and a bare `ahpd.actsFor` is refused on a host with people.
- **tool-policy** has the bot check the approver rule itself before it relays an answer, because the host saw `plugin:bot` and not the person.
- **The relay plan's record** says that replacing this check with the proof was chosen on 2026-12-23, and left for later.
- **`PolicyLimit`** exists for policies. The relay plan's record leaves budget and concurrency limits on one delegation for later, once they are enforced across session and model admission.

## Who writes

- **The bot plugin** holds the approver check.
- **tool-policy** is a brief, not built, at `e4d502eb0`: the code has no controlled tools and no `approve` lists.

## The change

- **The approver check.** The host checks the approver rule against the proven person, and the bot's own check goes.
- **Limits on a delegation.** A delegation may carry budget and concurrency limits, enforced at session and model admission.

## Open points

1. **Whether the approver check still moves to the host,** now that tool-policy is not built.
2. **Whether limits on a delegation are wanted.**
