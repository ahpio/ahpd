---
title: A host with people on and nobody added raises an alert
created: 2026-12-27
refs:
  - "[code://packages/sdk/src/host/root.ts](../../packages/sdk/src/host/root.ts) - root `_meta['ahpd.people']` sends `{ enabled, empty? }`, with `empty` for root and `user:read` holders"
  - "[code://packages/server/src/config.ts#L135](../../packages/server/src/config.ts#L135) - `PEOPLE_OFF_NOTE`, the warning the People setting's description already carries"
---

With people on and nobody added, only the deployment token connects, and today only the start log and `ahpd status` say so.
A host alert would show it in every client that lists host alerts, such as ahpw.
It would say: "People is on and nobody is added; only the deployment token connects."
It clears when the first person is added.
Softov chose on 2026-12-27 to keep client screens generic.
A restart already shows through `ahpd.restartNeeded`, and the People setting's description warns about turning it off.
This alert is the one case left that a client would otherwise draw by hand.
