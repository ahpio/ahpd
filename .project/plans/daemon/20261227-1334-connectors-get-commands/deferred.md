---
title: Connectors get commands from their operations - deferred
---

## What waits

| What | Why | Where it goes |
| --- | --- | --- |
| Sign in through to the end with a real Claude login and a real Dev Tunnel, from ahpw and from `ahpd connector signin` | Softov, 2026-12-27: tested the Edit and dialogs, "not the login part" | a check by hand |
| The owner field of `connector/update` and `connector/create` as a choice of who the reader may name | a row is the same for every reader, so `owner` is plain text in a form drawn from the operation; Softov, 2026-12-27: "we need to fix that" | being decided |
| ahpw's Edit sends `connector/update`, not `x-ahpd/connectors/put` | it reuses the Settings form, which puts; the host keeps the adapter and the kept secrets either way; Softov: fix later | ahpw's connector form |
| Validate a redirect sign-in in ahpw's step | ahpw reads a start with no device code as a pasted code, and no adapter here signs in by redirect yet; Softov: validate it | ahpw, when an adapter first signs in by redirect |
| A plugin's kind gets its commands from the daemon's manifest | Softov, 2026-12-27: "Ask running daemon"; make it later | a later plan of the brief |
| The other built-in kinds: agents, tunnels and clients | connectors came first; Softov: analyse later | a later plan of the brief |
| ahpw's operation dialog says "No parameters defined" for an operation with no input | seen on 2026-12-27, not chosen then; Softov: check it later | ahpw's operation dialog |
