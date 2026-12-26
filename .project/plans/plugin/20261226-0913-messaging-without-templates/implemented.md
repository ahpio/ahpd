---
title: Messaging works on a platform with no templates - implemented
date: 2026-12-26
refs:
  - git://feat/instagram-plugins
  - "[code://packages/messaging/src/hub.ts](../../../../packages/messaging/src/hub.ts)"
---

A platform with a window and no templates now gets a window error that says so.
Its questions go out as quick replies, and a reply sent from the vendor's app is kept and can pause the bot or the flow.

## What was built

- [`code://packages/messaging/src/hub.ts`](../../../../packages/messaging/src/hub.ts) - `windowError`, `templateError`, `fitChoices`, `ingestEcho`.
- [`code://packages/messaging/src/contract.ts`](../../../../packages/messaging/src/contract.ts) - `ChoiceMenu` with `quickReplies`, and the `echo` event.
- [`code://packages/flow/src/validate.ts`](../../../../packages/flow/src/validate.ts) - the `quickReplies` menu.

## Verified

- `packages/messaging/test/messaging-no-templates.test.ts`, 9 tests, and the messaging and flow suites.

## Departures from the plan

- none.

## Left for later

- nothing.
