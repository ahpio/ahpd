# @ahpd/whatsapp

[![npm](https://img.shields.io/npm/v/%40ahpd%2Fwhatsapp)](https://www.npmjs.com/package/@ahpd/whatsapp)
[![CI](https://github.com/ahpio/ahpd/actions/workflows/ci.yml/badge.svg)](https://github.com/ahpio/ahpd/actions/workflows/ci.yml)
![license MIT](https://img.shields.io/badge/license-MIT-blue)
![node >=22](https://img.shields.io/badge/node-%3E%3D22-5fa04e)
![Agent Host Protocol 1.1.0](https://img.shields.io/badge/AHP-1.1.0-0b7285)

[ahpio.com](https://ahpio.com) · [Docs](https://ahpio.github.io/ahpd/)

WhatsApp for the [`@ahpd/server`](https://www.npmjs.com/package/@ahpd/server) daemon, through the WhatsApp Business Cloud API. Each phone number is a `whatsapp` connector. Its messages go to [`@ahpd/messaging`](https://www.npmjs.com/package/@ahpd/messaging), and its actions are tools any agent can call.

Part of [ahpd](https://github.com/ahpio/ahpd). The source is in [`packages/whatsapp`](https://github.com/ahpio/ahpd/tree/main/packages/whatsapp).

## Install

```bash
ahpd plugin install @ahpd/whatsapp
ahpd restart
```

Update, remove and one-run flags such as `--plugin` are in [Plugins](https://github.com/ahpio/ahpd/blob/main/docs/server/PLUGINS.md).

## Options

| Option | Default | What it does |
| --- | --- | --- |
| `graphVersion` | `v25.0` | The Graph API version, for a connector that sets none |
| `profileEveryMs` | `21600000` (6 hours) | How often each open connector's Account view is read again |

## A connector

```json
{
  "id": "support-br",
  "adapter": "whatsapp",
  "owner": "team:support",
  "config": {
    "phoneNumberId": "1001001",
    "wabaId": "9009009",
    "token": "the system user token",
    "appSecret": "the app secret",
    "verifyToken": "a word you choose",
    "responder": "flow://welcome"
  }
}
```

From a shell, the same connector is a file and one command. The file is YAML or JSON, with the fields of the record, and the daemon needs `httpApi` on:

```yaml
# support-br.yaml
adapter: whatsapp
owner: team:support
config:
  phoneNumberId: "1001001"
  wabaId: "9009009"
  token: the system user token
  appSecret: the app secret
  verifyToken: a word you choose
  responder: flow://welcome
```

```bash
ahpd connector create support-br --from-file support-br.yaml
ahpd connector check support-br
```

A flag beside the file wins, such as `--title` or `--set responder=bot://sales`. `ahpd connector update support-br --from-file support-br.yaml` saves the file again, and keeps each secret the file leaves out.

| Field | What it is |
| --- | --- |
| `phoneNumberId` | The phone number's id in Meta's WhatsApp Manager |
| `wabaId` | The WhatsApp Business Account id, for the template actions |
| `token` | A system user access token. Kept in the vault |
| `appSecret` | The Meta app's secret, which signs each webhook call. Kept in the vault |
| `verifyToken` | The word Meta sends to verify the webhook URL. Kept in the vault |
| `responder` | Who answers a new conversation: `flow://<id>` or `bot://<slug>`. With none, it waits in the queue |
| `graphVersion` | The Graph API version for this number |
| `allowPersons` | Whether host persons can link their phone on this number. Default `true` |
| `files` | Which local files `send_file`, `upload_media` and `download_media` may read or write: `session` (the default, only the calling session's attachments), `folders` (those and the `folders` list) or `any` (any path the daemon may reach) |
| `folders` | With `files: folders`, the folders the actions may use besides the session's attachments, such as a bot's workspace |
| `simulate` | Send nothing to Meta, and keep what would be sent. To try flows and the inbox with no Meta account |

The connector's owner sees its conversations, and its flows run tools as that owner.

A save moves `token`, `appSecret` and `verifyToken` to the vault, under `connector/<id>/<field>` in the owner's scope, and the record keeps `{ "$secret": "<name>" }` in their place. A client reads the reference and never the value, and a field sent empty keeps the secret it holds. A connector saved by an older version kept them in its record. The daemon moves them to the vault the next time it opens the connector, and a read answers each one as `<set>` until then.

The connector's check reads the number from Meta with its token. It says the account as the display number and the verified name, such as `+55 67 99999-6777 · Shop`. That line is on the connector's row, beside its title in a session's MCP servers, and in what the model reads to pick a number.

## The webhook

In the Meta app, set the webhook URL to `https://<host>/plugins/whatsapp`, the verify token to the connector's `verifyToken`, and subscribe to `messages`. One URL serves every number: a call goes to the connector whose `phoneNumberId` it names.
Each change of a call is taken only when the `appSecret` of the connector it names signed the call. A call that no named connector signed is refused with `401`, and the changes for a connector that did not sign it are dropped. The connector's Webhook activity view shows the last calls and the ones refused.

## The account view

The connector's Account view shows what Meta serves for its number, from two reads:

| Read | Fields |
| --- | --- |
| `{phone-number-id}?fields=verified_name,display_phone_number,quality_rating` | The verified name, the phone number and the quality rating |
| `{phone-number-id}/whatsapp_business_profile` | About, description, address, email, websites, vertical and picture |

It also shows the connector's `phoneNumberId` and `wabaId`, and when the profile was last read.

The plugin reads the profile when the connector opens, after each check, and every 6 hours (`profileEveryMs`). The open does not wait for it. A read that fails is a line on the view, and the view keeps what Meta sent before.

Each value is shown as Meta sent it. A field Meta did not send is left out of the view, so it shows as missing rather than as empty text.

The picture is read once per read of the profile, with no token, and kept in memory. The host serves it at `whatsapp-picture://<connector id>/<hash>.<ext>`, which the view names, so it shows after Meta's link expires. Anyone signed in to the host may read it, as anyone may see it on Meta. A picture larger than 256 KiB, or one that is not a PNG, JPEG, GIF or WebP, is not shown, and the view says why.

## Messages

Text, media, locations, contacts, reactions, button and list replies, and delivery receipts come in. A flow's question goes out as reply buttons (up to 3) or a list (up to 10), as its `menu` says. Media is downloaded and kept with the message.

## Actions

The connector's actions are tools: send a message, a file, a template, buttons, a list, a link button, a location, a contact or a reaction; mark a message read; read stored messages; upload, find and download media; list, create, edit and delete templates; read phone numbers and the business profile, and update it; create a group and get its invite link. On a connector with `simulate` on, `simulate_inbound` puts a message in as if a contact sent it; a live connector does not offer it.

A file action with a local path follows the connector's `files`. With `session`, the default, or `folders`, a path outside the allowed folders is refused with `files_refused`. A relative path is read from the session's attachments. A link that leads out of a folder is refused too. With `any`, it reads or writes any path the daemon may reach, as before this setting.

## License

MIT © Softov
