# `@ahpd/messaging`

Messaging hub plugin for `ahpd`: contacts (`contact:<id>`), bridged host `conversation` sessions, takeover & release, inbox channel (`x-ahpd-conversations://`), 24-hour window enforcement, linked host persons, tool approval buttons, and platform-agnostic tools & automation triggers.

Platform plugins (`@ahpd/whatsapp`, future `@ahpd/telegram`, `@ahpd/instagram`, `@ahpd/webchat`, `@ahpd/discord`) plug in via `host.contribute('messaging.platform', driver)`.

## Configuration

```json
{
  "plugins": [
    { "name": "@ahpd/messaging" },
    { "name": "@ahpd/whatsapp" },
    { "name": "@ahpd/flow" }
  ]
}
```
