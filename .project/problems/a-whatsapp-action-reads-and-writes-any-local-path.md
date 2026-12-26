---
title: A WhatsApp action reads or writes any local path the model names
status: mitigated
date: 2026-12-26
severity: major
blocks: []
refs:
  - "[code://packages/whatsapp/src/adapter.ts#L816-L821](../../packages/whatsapp/src/adapter.ts#L816-L821) - `send_file` reads a `uri` that looks like a path and uploads it"
  - "[code://packages/whatsapp/src/adapter.ts#L1054-L1058](../../packages/whatsapp/src/adapter.ts#L1054-L1058) - `upload_media` reads `path`"
  - "[code://packages/whatsapp/src/adapter.ts#L1080-L1083](../../packages/whatsapp/src/adapter.ts#L1080-L1083) - `download_media` writes to `saveTo`"
  - "[code://packages/sdk/src/types/connectors.ts#L509-L523](../../packages/sdk/src/types/connectors.ts#L509-L523) - `ActionCall.files`, the session's attachments folder, which the adapter ignores"
  - "[code://.project/plans/plugin/20261226-0913-an-instagram-account-is-a-connector/plan.md](../plans/plugin/20261226-0913-an-instagram-account-is-a-connector/plan.md) - the Instagram plan, which fixed this"
  - git://dbe1b9300 - the change that added the WhatsApp actions
  - git://7b3ce808b - main when the problem was read
  - "[code://packages/whatsapp/src/adapter.ts#L719-L746](../../packages/whatsapp/src/adapter.ts#L719-L746) - `localPathFor`, the connector's `files` setting"
  - "[code://.project/plans/plugin/20261226-0913-an-instagram-account-is-a-connector/plan.md](../plans/plugin/20261226-0913-an-instagram-account-is-a-connector/plan.md) - the plan whose task 01 added the setting"
---

## Symptom

A model calls `whatsapp_send_file` with `uri` set to a local path, such as `/home/<user>/.ahpd/vault.json`.
The daemon reads the file, uploads it to Meta and sends it to the number in `to`.
`whatsapp_upload_media` with `path` reads the same way.
`whatsapp_download_media` with `saveTo` writes a downloaded file to any path the daemon may write.

## Cause

The three actions pass the model's string to `readFile` or `writeFile` with no check.
The adapter does not read `call.files`, the folder the host gives for the calling session's attachments.

## Impact

A session that binds a WhatsApp connector can send any file the daemon's user can read to any number, including the vault and the configuration.
It can also overwrite any file the daemon's user can write.
A prompt injected through an inbound message can ask for it.
A tool permission prompt shows the path, but an "always allow" removes that check.

## Workaround

Deny `host/whatsapp_send_file`, `host/whatsapp_upload_media` and `host/whatsapp_download_media` with a permission rule, or make them ask every time.

## Fix

Softov, 2026-12-26: make it a setting of each connector.
[Task 01 of the Instagram plan](../plans/plugin/20261226-0913-an-instagram-account-is-a-connector/task-01-whatsapp-checks-each-connector.md) added `files` and `folders` to the WhatsApp connector:

| `files` | What a file action may read or write |
| --- | --- |
| `any` | Any path the daemon may reach, as before |
| `session` | Only paths inside `call.files`, the calling session's attachments |
| `folders` | Paths inside `call.files` or one of the connector's `folders`, such as a bot's workspace |

A path outside the allowed folders is refused with `files_refused`, and so is a link that leads out of one.

## Open point

The default is `any`, so no connector changes until Softov picks the default.
The problem stays `mitigated` while a connector with no `files` reads any path.
Proposed: `session`, which the Instagram plugin uses for every local file.
