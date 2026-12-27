---
title: Cross-user systemd units and LoadCredential secret delivery - deferred
date: 2026-12-26
---

Items explicitly left out of PR 3 per Softov's 2026-12-26 answers.

| What | Why it waits | Where it goes |
| --- | --- | --- |
| `LoadCredentialEncrypted=` (`systemd-creds encrypt`) | Plain `LoadCredential=` in root-only persistent folder covers Ubuntu 22.04 (systemd 249) and keeps PR 3 small | future services follow-up |
| Controlling distro units `ahpd` did not write (`nginx`, `postgres`) | Out of scope for dedicated-user VPS apps; needs its own question | future services follow-up |
| `exec` actions, `health.exec`, and `settings.deliver.file` on `systemd-system` | Refused in PR 3 to avoid privilege confusion with `ahpd`'s OS user | future services follow-up if needed |
