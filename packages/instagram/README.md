# @ahpd/instagram

[![npm](https://img.shields.io/npm/v/%40ahpd%2Finstagram)](https://www.npmjs.com/package/@ahpd/instagram)
[![CI](https://github.com/ahpio/ahpd/actions/workflows/ci.yml/badge.svg)](https://github.com/ahpio/ahpd/actions/workflows/ci.yml)
![license MIT](https://img.shields.io/badge/license-MIT-blue)
![node >=22](https://img.shields.io/badge/node-%3E%3D22-5fa04e)
![Agent Host Protocol 1.1.0](https://img.shields.io/badge/AHP-1.1.0-0b7285)

[ahpio.com](https://ahpio.com) · [Docs](https://ahpio.github.io/ahpd/)

Instagram for the [`@ahpd/server`](https://www.npmjs.com/package/@ahpd/server) daemon, through Meta's Instagram API. Each professional account is an `instagram` connector. Its direct messages go to [`@ahpd/messaging`](https://www.npmjs.com/package/@ahpd/messaging), its comments and mentions fire the `instagram` trigger, and its actions are tools any agent can call.

Part of [ahpd](https://github.com/ahpio/ahpd). The source is in [`packages/instagram`](https://github.com/ahpio/ahpd/tree/main/packages/instagram).

## Install

```bash
ahpd plugin install @ahpd/messaging @ahpd/instagram
ahpd restart
```

Update, remove and one-run flags such as `--plugin` are in [Plugins](https://github.com/ahpio/ahpd/blob/main/docs/server/PLUGINS.md).

## Options

| Option | Default | What it does |
| --- | --- | --- |
| `graphVersion` | `v27.0` | The Graph API version, for a connector that sets none |
| `profileEveryMs` | `21600000` (6 hours) | How often each open connector's Account view is read again |

## Setups

Meta offers three ways to reach an account, and `login` names the one a connector uses.

| `login` | Setup | Host | Token | Page |
| --- | --- | --- | --- | --- |
| `unified` | Unified Login, which Meta recommends. A new connector's form starts on it | `graph.facebook.com` | A system user token (`EAA...`) that does not expire | None |
| `instagram` | Instagram Login, which Meta marks as deprecated in the App Dashboard. A saved connector with no `login` stays on it | `graph.instagram.com` | An Instagram Login token (`IG...`), refreshed by the plugin | None |
| `facebook` | Facebook Login | `graph.facebook.com` | A Page token (`EAA...`) | The Page linked to the account, in `pageId` |

On Unified Login, generate the token in the App Dashboard: Instagram, then API setup with unified login, then Generate token. The account must be added there, or assigned to the app's system user.

## A connector

```json
{
  "id": "shop",
  "adapter": "instagram",
  "owner": "team:support",
  "config": {
    "login": "unified",
    "token": "the token Generate token gave",
    "appId": "the Meta app id",
    "appSecret": "the Meta app secret",
    "verifyToken": "a word you choose",
    "responder": "flow://welcome"
  }
}
```

| Field | What it is |
| --- | --- |
| `login` | `unified`, `instagram` or `facebook`, as *Setups* says. A connector saved with no `login` is `instagram` |
| `accountId` | The professional account's id. The check finds it when empty. On `unified`, when the token reaches several accounts, the check lists them and asks for this field |
| `pageId` | The linked Facebook Page, on `facebook` only |
| `token` | An access token, kept in the vault. The plugin refreshes an Instagram Login token; a Unified Login token does not expire |
| `appId` | The Meta app's id, not the Instagram app id the dashboard also shows. On `unified` and `facebook`, the check says when the token belongs to another app |
| `appSecret` | The Meta app's secret, kept in the vault. It signs each webhook call and the token exchange |
| `verifyToken` | The word Meta sends to verify the webhook URL, kept in the vault |
| `responder` | Who answers a new conversation: `flow://<id>` or `bot://<slug>`. With none, it waits in the queue |
| `allowPersons` | Whether host persons can link their Instagram account on this connector. Default `true` |
| `echoTakeover` | Whether a reply sent from the Instagram app pauses the flow or the bot on that conversation. Default `true` |
| `graphVersion` | The Graph API version for this account |
| `publicUrl` | This daemon's public `https:` address, which Meta fetches served media from. When empty, it is `https://` and the `Host` the last webhook an App Secret signed came to; `X-Forwarded-Host` and an unsigned simulate delivery never set it, and a loopback `Host` gives none. Set it behind a reverse proxy that rewrites `Host` to localhost |
| `simulate` | Send nothing to Meta, and keep what would be sent. To try flows and the inbox with no Meta account |

The account must be a Business or Creator account. One account has one connector: the check of a second connector for the same account fails, and webhooks go to the first.

### The token

The check offers a pasted Instagram Login token to Meta's exchange once, for a token of about 60 days. The plugin looks at the token on open and every 6 hours, and refreshes it once it is a day old. It writes the new token to the vault before it uses it. A refresh that fails raises an alert on the connector. When fewer than 7 days are left, it also fires `token_expiring`, at most once a day. A Facebook Login token is not refreshed: paste a long-lived Page token. A Unified Login token does not expire, so it is never refreshed and never fires `token_expiring`.

A check that passes names the account as `@username`, which a model reads to tell two accounts apart.

The check reads the token's first letters, and refuses a token of the wrong side with no call to Meta. That is an `EAA...` token on `instagram`, or an `IG...` token on `unified` or `facebook`. On `facebook` with no `pageId`, it names the Pages the token reaches, or says it reaches none.

## The webhook

In the Meta app, set the webhook URL to `https://<host>/plugins/instagram` and the verify token to the connector's `verifyToken`. When a connector opens, the plugin subscribes to the fields it reads with `subscribed_apps`. It subscribes the Page on Facebook Login, and the account on the other setups. One URL serves every account.

Each entry of a call is taken only when the `appSecret` of its own account's connector signed the call. A call that no connector of its accounts signed is refused with `401`. The entries of an account whose connector did not sign it are dropped. An event seen in the last 48 hours is dropped, so Meta's retries do nothing twice. The connector's Webhook activity view shows the last calls and the ones refused.

## The account view

The connector's Account view shows what Meta serves for the account: the picture, username, name, biography, website, followers, follows and media count. It also shows the account id, the setup and the app id the connector names, and when the profile was last read.

| Setup | The read |
| --- | --- |
| `instagram` | `graph.instagram.com/me?fields=user_id,username,name,profile_picture_url,followers_count,follows_count,media_count,biography,website` |
| `facebook`, `unified` | `graph.facebook.com/{ig-id}?fields=id,username,name,profile_picture_url,followers_count,follows_count,media_count,biography,website` |

When Meta refuses the read, the plugin asks once more without `biography` and `website`, which not every setup is known to serve. On `unified` with no `accountId`, the view says the account is not found yet, and the first check that finds it reads the profile.

The plugin reads the profile when the connector opens, after each check, and every 6 hours (`profileEveryMs`). The open does not wait for it. A read that fails is a line on the view, and the view keeps what Meta sent before. A token of the wrong side is named on the view with no call to Meta.

Each value is shown as Meta sent it. A field Meta did not send is left out of the view, so it shows as missing rather than as empty text.

The picture is read once per read of the profile, with no token, and kept in memory. The host serves it at `instagram-picture://<connector id>/<hash>.<ext>`, which the view names, so it shows after Meta's link expires. Anyone signed in to the host may read it, as anyone may see it on Meta. A picture larger than 256 KiB, or one that is not a PNG, JPEG, GIF or WebP, is not shown, and the view says why.

## Messages

Text, media, story mentions and replies, shares, quick reply and button taps, reactions and read receipts come in. Instagram has no message templates, so a person can be answered only within 24 hours of their last message. A flow's question goes out as buttons (up to 3) or quick replies (up to 13), and as numbered text past that.

A reply someone sends from the Instagram app comes back as an echo. It is kept in the conversation and, with `echoTakeover`, pauses the flow or the bot there. While Meta's inbox holds a conversation, ahpd does not answer in it, until the inbox passes it back.

## Publishing

`publish_media` publishes an image, a reel, a story or a carousel of 2 to 10 items. It is a write tool, so the host asks before it runs, as its permission rules say, and a person may answer "always allow". A post at a later time is a scheduled call of the tool.

- The plugin reads the account's daily limit first, and answers `quota_exhausted` when no post is left. `get_publishing_limit` says what is left.
- A media is a public `https:` URL, or a file of the calling session's attachments. A path outside them is refused with `files_refused`.
- The plugin serves a file at `https://<publicUrl>/plugins/instagram/media/<token>`, a random token per file, until the post ends or 24 hours pass. Meta fetches it from there.
- An image must be a JPEG: any other image is refused with `media_rejected`. Converting it comes later.
- The plugin creates the container, checks it every 5 seconds, then publishes it. A video Meta is still processing after 5 minutes goes on in the background, checked each minute for 24 hours.
- Each publish is a job in the plugin's records, which `list_publications` lists. After a restart, the plugin resumes each job still `publishing`. A container Meta published already is never published twice.

## The trigger

The `instagram` trigger fires for one account, which an automation names in `connector`:

| Event | When |
| --- | --- |
| `comment` | A comment or a reply on the account's media |
| `mention` | A comment or a caption mentions the account |
| `story_mention` | A story mentions the account |
| `story_reply` | A person answered one of the account's stories |
| `live_comment` | A comment on a live broadcast |
| `publication_published` | A publication went live, with its permalink |
| `publication_failed` | A publication failed, with the reason |
| `token_expiring` | The token has fewer than 7 days left and could not be refreshed |

## Actions

The connector's actions are tools named `instagram_<action>`. A list answers `{ items, next }`, and a call passes `next` back for the next page.

- **Account:** `get_account`, which also says the setup and the actions it serves.
- **Messages:** `send_message` (with up to 13 quick replies), `send_media`, `send_private_reply`, `react_to_message`, `mark_seen`, `list_conversations`, `read_conversation`, `get_user_profile` and, on a connector with `simulate` on only, `simulate_inbound`.
- **Publishing:** `publish_media`, `list_publications` and `get_publishing_limit`.
- **Media:** `list_media`, `get_media`, `list_stories` and `set_comments_enabled`.
- **Comments:** `list_comments`, `reply_to_comment`, `create_comment`, `hide_comment`, `delete_comment`, `list_mentions` and `reply_to_mention`.
- **Insights:** `get_account_insights` and `get_media_insights`.
- **Facebook Login only:** `delete_media`, `like`, `search_hashtag`, `discover_business` and `list_live_media`. Hashtag search and business discovery also need Meta's Public Content Access. Unified Login does not offer them until a live check shows Meta serves them there.
- **Ice breakers:** `set_ice_breakers` sets up to 4 questions a person can tap to start a conversation.

Each action says its effect: a read, a write, or `delete_comment` and `delete_media`, which destroy and so ask every time. A connector offers only the actions its setup runs. Each call names the ids it touched, such as a comment or a media, for the host's audit, and never a message's text.

`send_message` with `humanAgent` sends with Meta's `HUMAN_AGENT` tag, which answers up to 7 days after the person last wrote. Meta allows it only for a person's reply, from an app with its Human Agent feature. A call from an automation, a bot or a plugin is refused.

On Facebook Login, a local video is sent to Meta as bytes, through a resumable upload, rather than served.

An action that the connector's setup does not serve answers `unsupported`, with the setup and the permission it needs. A failure comes back as one of `files_refused`, `window_closed`, `quota_exhausted`, `rate_limited`, `token_invalid`, `permission_missing`, `media_rejected`, `not_found` and `meta_error`, with what to do next. The plugin keeps to Meta's limits per account, and slows down above 80 percent of Meta's usage. A failed read is tried twice more, and a write never is.

## License

MIT © Softov
