---
title: An ACP session shows its account plan - deferred
date: 2026-12-18
---

Vendor-specific ACP RPCs and extra CLI parsers discovered in [usage-keys-of-acp-agents.md](../../../research/usage-keys-of-acp-agents.md) wait for dedicated follow-up plans.

| What | Why it waits | Where it goes |
| --- | --- | --- |
| Codex ACP unstable `quota/status`, `quota/status_update` and `auth/status` | Uses ACP unstable methods outside the pinned `@agentclientprotocol/sdk` range and needs connection hooks beyond `mapping.ts` | acp |
| Goose `_goose/unstable/context/report` and opt-in `_goose/unstable/session/update` (`message_usage`) | Vendor-specific RPC and opt-in capability mapping 7 Goose categories to `contextAttribution` | acp |
| omp `_omp/usage`, `omp usage --json` and `omp stats --json` | Needs a dedicated preset parser and live output check against the omp CLI | acp |
