---
title: Deploy plugin and service prefix validation - deferred
date: 2026-12-25
---

Items intentionally deferred from services PR 3 per Softov's decisions on 2026-12-25.

| What | Why it waits | Where it goes |
| --- | --- | --- |
| Inline `deployed` and `deploying` live fields on `service://` rows | Requires a generic SDK row-enrichment hook on `ListOperation` without `@ahpd/services` importing `@ahpd/deploy` (Decision 5A) | future SDK follow-up plan |
| `image` deploy strategy (`docker pull` and digest `exec`) | Marked "Later" in the services brief (Decision 4A) | future deploy follow-up plan |
| `process-compose` and `kubernetes` service kinds | Separate follow-up PRs after `@ahpd/deploy` | future services follow-up plans |
