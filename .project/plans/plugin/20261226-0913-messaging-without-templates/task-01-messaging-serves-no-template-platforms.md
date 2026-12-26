---
title: Messaging serves a platform with no templates
status: done
depends: []
layer: messaging
refs:
  - "[code://packages/messaging/src/hub.ts](../../../../packages/messaging/src/hub.ts) - the window, the choices and the echo"
  - "[code://packages/messaging/src/contract.ts](../../../../packages/messaging/src/contract.ts) - `ChoiceMenu` and the `echo` event"
---

## Objective

The window error names what the platform allows, and a `choices` message is drawn as the platform can.
An echo is an outbound message that can pause the responder.

## Files

- `UPDATE: packages/messaging/src/contract.ts` - add `quickReplies` to `ChoiceMenu` and the `echo` inbound event.
- `UPDATE: packages/messaging/src/hub.ts` - `windowError`, `templateError`, `fitChoices` and `ingestEcho`.
- `UPDATE: packages/flow/src/types.ts` - add `quickReplies` to `AskMenu`.
- `UPDATE: packages/flow/src/validate.ts` - accept `quickReplies` with at most 13 options.
- `UPDATE: packages/flow/README.md` - the menu table.
- `UPDATE: packages/messaging/README.md` - the window, the choices and the echo.
- `CREATE: packages/messaging/test/messaging-no-templates.test.ts` - the three behaviours against a fake driver.

## Steps

1. Make `windowError` answer `window_closed` with no template advice when `window.template` is `false`.
2. Add `templateError`, and check it before a template send.
3. Add `fitChoices`, and apply it to every message `sendStructured` hands the driver.
4. Add the `echo` event, and queue it with the chat's inbound messages.
5. Add `ingestEcho`, which drops a known id, keeps an outbound record and claims the conversation on `takeover`.
6. Add `quickReplies` to the flow's menu and its check.

## Validation

- `pnpm test packages/messaging packages/flow`: 45 tests, with the new file.

## Resume

Done 2026-12-26.
