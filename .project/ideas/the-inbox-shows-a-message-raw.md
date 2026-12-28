---
title: The inbox shows a message raw
created: 2026-12-28
refs:
  - "[code://packages/messaging/src/hub.ts](../../packages/messaging/src/hub.ts) - the hub that keeps each message a platform plugin hands it"
  - "[code://packages/whatsapp/src/plugin.ts](../../packages/whatsapp/src/plugin.ts) - a platform plugin, which reads the vendor's webhook before it becomes a message"
  - "[code://packages/instagram/src/plugin.ts](../../packages/instagram/src/plugin.ts) - the same for Instagram"
---

A message in the inbox has a raw view: what the platform sent for it, such as Meta's webhook entry and its ids, beside the message as the inbox draws it.
Softov asked for it on 2026-12-26, while the duplicate echoes and the reaction ids of Instagram were being debugged: "its possible to have a raw view also on inbox? that way we can also see more information about the message to debug.. can be done latter."
It needs the platform's payload kept with the message, which a platform plugin has and the hub does not keep today, and a client that draws it, such as ahpw's inbox.
