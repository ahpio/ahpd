---
title: Connectors get commands from their operations - deferred
---

## What waits

| What | Why | Where it goes |
| --- | --- | --- |
| A redirect sign-in in ahpw's step | ahpw reads a start with no device code as a pasted code, and no adapter here signs in by redirect yet | ahpw, when an adapter first signs in by redirect |
| A plugin's kind gets its commands from the daemon's manifest | Softov, 2026-12-27: "Ask running daemon" | a later plan of the brief |
| The other built-in kinds: agents, tunnels and clients | connectors came first | a later plan of the brief |
| A refusal that says the list holds no such id | `x-ahpd/invokeOperation` says the operation is not offered | an sdk change to `invokeOperation`, for every channel |
| The owner field of `connector/update` as a choice of who the reader may name | a row's form is the same for every reader, so `owner` is plain text there; ahpw draws Edit with its own Settings form, which lists the owners | the sdk, when an operation's form can be drawn per reader |
| ahpw's Edit sends `connector/update`, not `x-ahpd/connectors/put` | it reuses the Settings form, which puts; the host keeps the adapter and the kept secrets either way | ahpw's connector form |
