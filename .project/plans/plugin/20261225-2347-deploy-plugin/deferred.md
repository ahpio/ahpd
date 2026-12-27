---
title: Deploy plugin and service prefix validation - deferred
date: 2026-12-27
---

Items deferred from the deploy and services follow-up roadmap.

| What | Why it waits | Where it goes |
| --- | --- | --- |
| Inline `deployed` and `deploying` live fields on `service://` rows | Built in PR #818 (`23ab55041`) | [plans/plugin/20261226-1505-service-deployed-live-fields/plan.md](../20261226-1505-service-deployed-live-fields/plan.md) |
| `image` deploy strategy (`docker pull` and digest `exec`) | Built in PR #819 (`a847e4329`) | [plans/plugin/20261226-2044-deploy-image-strategy/plan.md](../20261226-2044-deploy-image-strategy/plan.md) |
| Cross-user `systemd-system` units and plain `LoadCredential=` | Built in PR #821 (`e82d1dee7`) | [plans/plugin/20261226-2314-systemd-cross-user-credentials/plan.md](../20261226-2314-systemd-cross-user-credentials/plan.md) |
| `process-compose` service kind | Planned for PR 4a in `@ahpd/services` | [plans/plugin/20261227-0445-services-process-compose/plan.md](../20261227-0445-services-process-compose/plan.md) |
| `kubernetes` service kind | Postponed (Softov, 2026-12-27) until there is a real cluster to test on. Correction for when it returns: `kubectl rollout restart` and storing a replica count in an annotation both require `patch` on `deployments`, the same RBAC that image updates need, so restart-only does not give smaller RBAC. | future services follow-up plan |
