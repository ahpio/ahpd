---
title: What the Instagram Platform lets an ahpd connector do, and the ways to reach it
date: 2026-12-26
refs:
  - https://developers.facebook.com/docs/instagram-platform/overview - the three setups, their hosts, tokens and permissions
  - https://developers.facebook.com/documentation/instagram-platform/llms.txt - the index of every Instagram Platform page, used to check what does not exist
  - https://developers.facebook.com/docs/graph-api/changelog - Graph API v27.0, released 2026-11-04
  - https://developers.facebook.com/docs/instagram-platform/changelog - the Instagram changes from 2025 to 2026 named in this note
  - npm://@activepieces/piece-instagram-business@1.1.6 - the Activepieces piece read as a code reference on 2026-12-26
  - npm://facebook-nodejs-business-sdk@27.0.1 - Meta's generated Node SDK, checked in its tarball
---

# What the Instagram Platform lets an ahpd connector do

This note holds the facts that the Instagram connector brief builds on. The brief is at `git://64aee3813`, and [the Instagram plan](../plans/plugin/20261226-0913-an-instagram-account-is-a-connector/plan.md) built it.
Every fact was read on 2026-12-26 from a Meta page, unless it is marked **unverified** or **conflict**.
Meta is moving its pages from `/docs/...` to `/documentation/...`, so a link can redirect.
The mobile app does more than the public API, so a feature is in this note only when a documented endpoint exists for it.

## The three setups

Meta offers three ways to call the Instagram API, and each one fixes the host, the token and the permission names.
All three serve professional accounts only: Business or Creator.
No setup serves a personal account, because the Instagram Basic Display API stopped on 2024-12-04 ([announcement](https://developers.facebook.com/blog/post/2024/09/04/update-on-instagram-basic-display-api)).

| Setup | Host | Token | Needs | Meta's position |
| --- | --- | --- | --- | --- |
| Instagram API with Instagram Login | `graph.instagram.com` | Instagram user token, 60 days, refreshable | A professional account. No Facebook Page | "for existing Instagram Login integrations" |
| Instagram API with Facebook Login | `graph.facebook.com` | Facebook user token, or a Page token that does not expire | A Facebook Page linked to the account, and a role on it | The full feature set, with messaging through the Messenger Platform |
| Instagram API with Unified Login | `graph.facebook.com` | Business Integration System User (BISU) token | A business portfolio. No Page | "recommended for new integrations"; new features come only here |

Sources: [overview](https://developers.facebook.com/docs/instagram-platform/overview), [Instagram Login](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login.md), [Unified Login](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login.md).

- One Meta app uses Facebook Login or Instagram Login, not both. The app is of the **Business** type ([app review](https://developers.facebook.com/documentation/instagram-platform/app-review.md)).
- Some features exclude Creator accounts, such as product tagging ([product tagging](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-facebook-login/product-tagging.md)).
- Graph API v27.0 is the current version (2026-11-04). The WhatsApp plugin defaults to v25.0 ([changelog](https://developers.facebook.com/docs/graph-api/changelog)).

## Sign-in and tokens

### Instagram Login

Steps, from [Business Login for Instagram](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/business-login):

1. Send the person to `https://www.instagram.com/oauth/authorize` with `client_id`, `redirect_uri`, `response_type=code`, `scope` and `state`.
2. Exchange the code, valid one hour and once, at `POST https://api.instagram.com/oauth/access_token`. The answer is a one-hour token, the `user_id` and the permissions.
3. Exchange that token at `GET https://graph.instagram.com/access_token?grant_type=ig_exchange_token`, with the app secret, for a token of about 60 days.
4. Refresh at `GET https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token`. The token must be at least 24 hours old and not expired. A token not refreshed in 60 days is lost, and the person signs in again.

- The App Dashboard has a "Generate token" button that answers a 60-day token for an account that has a role on the app ([get started](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/get-started.md)).
- The scopes are `instagram_business_basic`, `instagram_business_manage_messages`, `instagram_business_content_publish`, `instagram_business_manage_comments` and `instagram_business_manage_insights`. The old `business_*` names stopped on 2025-01-27.
- **Conflict:** the Login page does not list `instagram_business_manage_insights`, and the [insights reference](https://developers.facebook.com/documentation/instagram-platform/api-reference/instagram-user/insights.md) requires it. Ask for it.

### Facebook Login

- A short-lived user token becomes a 60-day token through `grant_type=fb_exchange_token`. A Page token read with a long-lived user token from `/me/accounts` has no expiry date, but Meta can invalidate it ([long-lived tokens](https://developers.facebook.com/docs/facebook-login/guides/access-tokens/get-long-lived)).
- The permissions are `instagram_basic`, `instagram_content_publish`, `instagram_manage_comments`, `instagram_manage_insights`, `instagram_manage_messages`, `pages_show_list`, `pages_read_engagement`, `pages_manage_metadata` (webhooks, user profile), `pages_messaging` (private replies) and `business_management`.
- Newer permissions only this setup has: `instagram_manage_contents` (delete media) and `instagram_manage_engagement` (likes).
- The Activepieces piece asks for exactly this Facebook Login set and finds the account through `/me/accounts?fields=instagram_business_account`.

### Unified Login

- A person signs in with Instagram or Facebook through a `config_id` set in the App Dashboard. The code is exchanged at `graph.facebook.com/v27.0/oauth/access_token` for a BISU token that the person's business portfolio owns ([authentication](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/authentication.md)).
- The configuration sets the expiry, and the "BISU Access Token Management API" refreshes it, with the client's business id.
- `/me/assigned_instagram_accounts` lists the accounts.
- The App Dashboard marks "API setup with Instagram login" as deprecated, and recommends "API setup with unified login" (seen by Softov on 2026-12-26).

#### Verified live on 2026-12-26

The coordinator called Meta with the token that the dashboard's generator gives under unified login, on Graph v27.0.

| Call | Answer |
| --- | --- |
| `debug_token` of the token | `type: SYSTEM_USER`, `expires_at: 0` (never expires), `data_access_expires_at: 0`. The app is the Meta app itself, not the Instagram app id. Granular scopes `instagram_basic`, `instagram_manage_comments`, `instagram_content_publish`, `instagram_manage_messages`, with no `target_ids` |
| `GET graph.facebook.com/v27.0/me?fields=id,name` | The system user, named "<App> System User" |
| `GET .../me/accounts`, `GET .../me/assigned_pages` | Empty: no Page is involved |
| `GET .../me/assigned_instagram_accounts?fields=id,username` | The account's `id` and `username`, with `paging`. This is how the account id is found |
| `GET .../{ig-id}?fields=id,username,followers_count,media_count` | The account |
| `GET .../{ig-id}/subscribed_apps` | The app, with fields that include `comments`, `live_comments`, `mentions`, `message_edit`, `message_reactions`, `messages`, `messaging_optins`, `messaging_postbacks`, `messaging_referral`, `messaging_seen`, `standby`, `story_insights` and `share_to_story`. The subscription is on the account id, with no Page |
| `GET .../{ig-id}/content_publishing_limit` | `{"data":[{"quota_usage":0}]}` |
| `GET .../{ig-id}/conversations?platform=instagram` | `{"data":[]}` |
| The same token on `graph.instagram.com` | It does not parse |

Public sources other than Meta's pages say more, **unverified**:

- A send is `POST graph.facebook.com/{ig-id}/messages`.
- A webhook delivery has the object `instagram`, with each entry keyed by the account id, and is signed with the Meta app's secret.

### Access levels and review

| Case | App Review | Business Verification |
| --- | --- | --- |
| Own app, own accounts with a role on it, Standard Access | Not required ([app review](https://developers.facebook.com/documentation/instagram-platform/app-review.md)) | **Unclear**: the [webhook setup](https://developers.facebook.com/documentation/instagram-platform/webhooks/setup) says "required for production access" |
| Tech Provider serving other businesses, Advanced Access | Required | Required ([access levels](https://developers.facebook.com/docs/graph-api/overview/access-levels)) |
| Human Agent feature, Public Content Access, product tagging | Required, per feature | Required |

- Webhooks reach an app only when the app is **Live** ([webhook setup](https://developers.facebook.com/documentation/instagram-platform/webhooks/setup)). A Live app with only Standard Access still serves only the accounts with a role ([app modes](https://developers.facebook.com/docs/development/build-and-test/app-modes)).
- So a self-hosted operator makes one Business app, adds each account they manage as a role, and switches the app to Live. Whether that case needs Business Verification is to be tested with a real app.
- A Live app needs a public privacy policy URL, and a data deletion URL or callback ([data deletion callback](https://developers.facebook.com/docs/development/create-an-app/app-dashboard/data-deletion-callback)).

## Messaging

Sources: [messaging API](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/messaging-api), [send on Facebook Login](https://developers.facebook.com/docs/messenger-platform/instagram/features/send-message), [policy](https://developers.facebook.com/documentation/business-messaging/messenger-platform/policy).

- A send is `POST /<IG_ID>/messages` on Instagram Login and `POST /<PAGE_ID>/messages` on Facebook Login, with `recipient.id`, the Instagram-scoped id (IGSID). On Unified Login it is `POST /<IG_ID>/messages` on `graph.facebook.com` (**unverified**).
- The person must write first. The app may answer for 24 hours after their last message. After a click-to-Instagram-Direct ad, the first answer may come up to 7 days later.
- The `HUMAN_AGENT` tag extends the window to 7 days, for a person who answers, never for automation. It needs the Human Agent feature, which needs App Review ([human agent](https://developers.facebook.com/documentation/development/features-reference/human-agent.md)). The exact request syntax is **unverified** on a Meta page.
- A send outside the window fails with error `10`, subcode `2534022`.
- There are no message templates and no group chats.

| What is sent | Limits |
| --- | --- |
| Text | UTF-8, at most 1000 bytes |
| Image | PNG or JPEG, 8 MB, up to 10 in one message (since 2026-05-06), by URL or `attachment_id` |
| Audio, video | 25 MB |
| File | PDF only, 25 MB (since 2025-12-19) |
| Sticker | `like_heart` |
| Reaction | `sender_action` `react` and `unreact`, with `payload.message_id`; `reaction` is any emoji or `love`. The page names no limit on which messages take one |
| Reply to a message | `reply_to.mid` |
| Quick replies | At most 13, title cut at 20 characters, text only, not on desktop ([quick replies](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/messaging-api/quick-replies.md)) |
| Generic template | At most 10 cards, 3 buttons each, `web_url` or `postback`, not on desktop |
| Button template, persistent menu | Yes |
| Ice breakers | At most 4 questions, per locale, through `/<IG_ID>/messenger_profile` ([ice breakers](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/messaging-api/ice-breakers.md)) |
| Typing, seen | `typing_on`, `typing_off`, `mark_seen`, each a request of its own ([sender actions](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/messaging-api/sender-actions.md)) |

- **Conversation history** comes from `GET /<IG_ID>/conversations`, then `/<conversation>?fields=messages`. Only the **20 latest messages** answer their details; older ones answer an error. A Requests-folder thread idle for 30 days is not listed. The limit is 2 calls a second per account ([conversations API](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/conversations-api.md)).
- **The profile of a sender** comes from `GET /<IGSID>?fields=name,username,profile_pic,follower_count,is_user_follow_business,is_business_follow_user,is_verified_user`. It answers only after that person messaged the account or tapped an ice breaker. The picture URL expires in a few days ([user profile](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/messaging-api/user-profile.md)).
- **The Requests folder** holds a message from a person who does not follow the account. The thread moves to the inbox when the app answers. A message read through the API is not shown as read in the app until somebody answers.
- **Story replies and story mentions** arrive on the `messages` webhook, as `reply_to.story` and as a `story_mention` attachment. A message carries the flags `is_echo`, `is_deleted`, `is_unsupported` and `is_self` ([webhook examples](https://developers.facebook.com/documentation/instagram-platform/webhooks/examples.md)).
- **A private reply** answers a comment in the commenter's inbox: `recipient.comment_id`, once per comment, within 7 days, at most 750 an hour. Further messages need the person to answer first ([private replies](https://developers.facebook.com/documentation/instagram-platform/private-replies.md)).
- **Conversation routing** replaced the Handover Protocol on Instagram. When Meta's own Inbox is the default app, another app receives `standby` and `messaging_handover` events. With no default app, every app receives every message, so two apps can both answer ([conversation routing](https://developers.facebook.com/docs/messenger-platform/instagram/features/conversation-routing)).
- **Disclosure of automation** is required where the law requires it, and Meta recommends it everywhere.
  It comes at the start, after a gap, and when a bot takes over from a person.
- WhatsApp banned general-purpose AI assistants on 2026-01-15. No such rule was found for Instagram (**unverified** either way).

### Message ids

A live Unified Login test on Graph v27.0, on 2026-12-26, gave one outbound message two ids.

| Where | Id |
| --- | --- |
| The Send API's `message_id` | base64 of `new_ig_dm_item:1:IGMessageID:<ig-id>:<thread>:<message>` |
| The webhook echo's `mid` | base64 of `ig_dm_item:1:IGMessageID:<ig-id>:<thread>:<message>`, with the same thread and message |

- Meta escapes standard base64: `ZA` stands for `Z`, and `ZD` stands for each `=` of the padding.
  The echo `aWdf...AZDZD` decodes to `ig_dm_item:1:...` once each `ZA` is `Z` and each `ZD` is `=`.
  Encoding the decoded text again, with the same two escapes, gives Meta's string back exactly.
- The conversations API lists every message, the contact's too, in the `new_ig_dm_item` form.
- A reaction is taken only with the `new_` form: `{"recipient_id": ...}` came back for an inbound message.
  The webhook form of the same message was refused with code 100, subcode 2534002, "message id invalid or deleted".
  Checked by hand on 2026-12-26 with `sender_action: react` and `reaction: love`.
- A reply's `reply_to.mid` is the other way round: the webhook form works, and the `new_` form was refused with the same "invalid or deleted" error (seen from ahpw on 2026-12-26).
- The echo of a send came about 0.5 s **before** the Send API answered.
- No Meta page describes either form or the escapes.
  [`code://packages/instagram/src/ids.ts`](../../packages/instagram/src/ids.ts) decodes both forms, and keeps any other id as it came.

## Webhooks

Sources: [setup](https://developers.facebook.com/documentation/instagram-platform/webhooks/setup), [fields](https://developers.facebook.com/documentation/instagram-platform/webhooks/fields).

- The handshake is the same as WhatsApp's: a GET with `hub.mode`, `hub.verify_token` and `hub.challenge`, and a POST signed `X-Hub-Signature-256: sha256=<HMAC-SHA256 of the body with the app secret>`.
- A failed delivery is retried for **36 hours** and then dropped. A delivery can come **twice**. A batch holds up to 1000 updates. Nothing is kept for later reading.
- An app subscribes per account: `POST /<IG_ID>/subscribed_apps?subscribed_fields=...` on Instagram Login and Unified Login, `POST /<PAGE_ID>/subscribed_apps` on Facebook Login. The fields are also set once per app in the App Dashboard.
- Comment and mention webhooks need a **public** account.
- Meta can also send with mutual TLS, from the CA `meta-outbound-api-ca-2025-12.pem`.

| Field | Instagram Login | Facebook Login |
| --- | --- | --- |
| `messages`, `messaging_postbacks`, `messaging_seen`, `messaging_referral`, `message_reactions`, `messaging_handover`, `standby` | Yes | Yes, through the Messenger Platform product |
| `message_echoes` | Yes | In `messages` with `is_echo` |
| `message_edit` | In the [changelog](https://developers.facebook.com/docs/instagram-platform/changelog) since 2025-09-10, **not** in the fields table (**conflict**) | Same |
| `comments`, `live_comments` | Yes. A mention comes inside `comments` | Yes |
| `mentions` | No | Yes |
| `story_insights` | No | Yes |

## Publishing

Sources: [content publishing](https://developers.facebook.com/documentation/instagram-platform/content-publishing.md), [media reference](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media.md).

1. `POST /<IG_ID>/media` makes a container from a media URL and a caption.
2. `GET /<container>?fields=status_code` answers `IN_PROGRESS`, `FINISHED`, `ERROR`, `EXPIRED` or `PUBLISHED`. Meta asks for one poll a minute, for at most 5 minutes. The Activepieces piece polls every 5 seconds, with a 5-minute deadline.
3. `POST /<IG_ID>/media_publish` with `creation_id` publishes it and answers the media id.

- The kinds are image, video, `REELS`, `STORIES` and `CAROUSEL`. A trial reel is `REELS` with `trial_params`.
- **Meta fetches the media from a public URL.** A resumable upload through `rupload.facebook.com` exists only on Facebook Login, for video ([resumable uploads](https://developers.facebook.com/documentation/instagram-platform/content-publishing/resumable-uploads.md)). No upload of local bytes was found for Instagram Login (**unverified**).
- An image is **JPEG only**, at most 8 MB, aspect from 4:5 to 1.91:1. A reel is MOV or MP4, 3 seconds to 15 minutes, at most 300 MB. A story video is 3 to 60 seconds.
- A caption has at most 2200 characters, 30 hashtags and 20 mentions.
- A container expires after 24 hours. An account makes at most 400 containers a day.
- **Conflict:** the guide says 100 posts a day, and `GET /<IG_ID>/content_publishing_limit` says `quota_total` 50 ([publishing limit](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/content_publishing_limit.md)). Read the endpoint at run time.
- **Conflict:** the guide says a carousel holds up to 20 items, and error `2207028` says 2 to 10. Test it.
- The optional fields are `user_tags`, `location_id`, `collaborators` (at most 3), `alt_text` (images), `cover_url`, `thumb_offset`, `share_to_feed`, `audio_name` and `is_ai_generated`. Product tags, paid partnership and polls are Facebook Login only. Which optional fields Instagram Login takes is not fully stated (**unverified**).
- **Instagram schedules nothing and keeps no drafts.** A scheduled post is a post that ahpd publishes at the time.
- **A caption cannot be edited.** `POST /<media>` changes only `comment_enabled` ([media reference](https://developers.facebook.com/documentation/instagram-platform/reference/instagram-media.md)).
- **Deleting media** is `DELETE /<media>`, since 2025-12-03, on Facebook Login only, with `instagram_manage_contents`. A carousel child or an ad cannot be deleted.
- A media answers `id`, `media_type`, `media_product_type`, `media_url`, `permalink`, `shortcode`, `thumbnail_url`, `timestamp`, `caption`, `like_count`, `comments_count` and more. `media_url` can be absent (copyrighted audio), so fall back to `permalink`. `GET /<IG_ID>/media` lists at most 10,000 and no stories; `/stories` lists the live stories.

## Engagement

| What | Instagram Login | Facebook Login | Source |
| --- | --- | --- | --- |
| Read comments and replies, reply, hide, unhide, delete, turn comments on or off | Yes | Yes | [comment moderation](https://developers.facebook.com/documentation/instagram-platform/comment-moderation.md) |
| Media the account is tagged in (`/tags`), answer a mention (`/mentions`) | Yes | Yes, plus `mentioned_media` and `mentioned_comment` | [mentions](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/mentions.md) |
| Like and unlike media and comments (`/<IG_ID>/likes`) | No | Yes, since 2026-04-22, `instagram_manage_engagement`. Not stories. More than 50 calls in 5 seconds locks the account for an hour | [user likes](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/user-likes.md) |
| Hashtag search | No | Yes, with Public Content Access (reviewed). 30 hashtags per 7 days | [hashtag search](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-facebook-login/hashtag-search.md) |
| Read another business account's public profile and media | No | Yes, business discovery | [business discovery](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-facebook-login/business-discovery.md) |
| Accept or decline a collaboration invite | **Unverified** | Yes, since 2025-12-03 | [changelog](https://developers.facebook.com/docs/instagram-platform/changelog) |
| Follow, unfollow, list followers or following, search people | No | No | Absent from the [index](https://developers.facebook.com/documentation/instagram-platform/llms.txt) |

## Insights

Sources: [account insights](https://developers.facebook.com/documentation/instagram-platform/api-reference/instagram-user/insights.md), [media insights](https://developers.facebook.com/documentation/instagram-platform/reference/instagram-media/insights.md).

- **Account:** `reach`, `views`, `accounts_engaged`, `total_interactions`, `likes`, `comments`, `saves`, `shares`, `replies`, `follows_and_unfollows`, `follower_count` (last 30 days), `profile_links_taps`, `online_followers`, and the demographics `follower_demographics`, `engaged_audience_demographics` and `reached_audience_demographics`.
- **Media:** `reach`, `views`, `likes`, `comments`, `saved`, `shares`, `total_interactions`, `profile_visits`, `follows`. Reels add watch time and skip rate. Stories add `navigation` and `replies`.
- `impressions`, `plays` and `video_views` are gone since 2025. `views` replaces them.
- Instagram Login lacks `viewers`, `total_*`, `reposts`, `link_clicks` and the `story_insights` webhook.
- Many metrics need **100 followers**. Data can be 48 hours late. A demographic answers its top 45 values. Story metrics last **24 hours**. Metrics are kept **2 years**.
- Follower growth is the `follower_count` series and `follows_and_unfollows`. There is no list of who followed.

## Rate limits

Source: [rate limiting](https://developers.facebook.com/docs/graph-api/overview/rate-limiting).

- **Business use case limit:** calls a day = 4800 × the impressions of the account's content in the last 24 hours, per app and account. Messaging, hashtag search and business discovery are counted apart.
- `X-Business-Use-Case-Usage` answers `call_count`, `total_cputime`, `total_time` and `estimated_time_to_regain_access` in minutes. `X-App-Usage` answers the app-wide figure.
- The error codes are `4` (app), `17` (user), `32` (Page), `613` (custom) and `80002` (Instagram limit).

| Limit | Value |
| --- | --- |
| Send API, text and reactions | 100 a second per account |
| Send API, audio and video | 10 a second |
| Conversations API | 2 a second |
| Private replies | 750 an hour |
| Posts | 50 or 100 a day (conflict); 400 containers a day |
| Likes | 50 in 5 seconds, then an hour locked |
| Hashtags | 30 a week |

## Other capabilities found

- **Live:** start a broadcast over RTMPS, read and post live comments, and the `live_comments` webhook, on Facebook Login ([live API](https://developers.facebook.com/documentation/instagram-platform/live-api.md)).
- **Product tagging and partnership ads:** Facebook or Unified Login, with a shop, review and a verified business.
- **oEmbed:** `GET /instagram_oembed` embeds a public post, with no token since 2026-05-15 ([oEmbed](https://developers.facebook.com/documentation/instagram-platform/oembed.md)).
- **Welcome message ads and Click-to-Direct ads:** through the Marketing API. They open a longer first window.
- **Threads:** a separate API and product ([Threads](https://developers.facebook.com/docs/threads)); a later plugin, not this one.
- **AI label:** `is_ai_generated` on a post, since 2026-06-22.

## Capability matrix

`IG` is Instagram Login and `FB` is Facebook Login. "Restricted" means it works within a limit or with a review.

| Capability | Supported | Setup | Permissions | Limits |
| --- | --- | --- | --- | --- |
| Receive messages | Yes | IG, FB | `*_manage_messages` | App Live; the person writes first |
| Send text, image, audio, video, PDF | Yes | IG, FB | `*_manage_messages` | 24-hour window; sizes in *Messaging* |
| Answer for 7 days (Human Agent) | Restricted | IG, FB | Human Agent feature | App Review; a person answers |
| Quick replies, templates, ice breakers, menu | Yes | IG, FB | `*_manage_messages` | Not on desktop |
| Reactions, reply to a message, typing, seen | Yes | IG, FB | `*_manage_messages` | |
| Read conversation history | Restricted | IG, FB | `*_manage_messages` | 20 latest messages; 2 calls a second |
| Sender profile | Restricted | IG, FB | `*_manage_messages` | After the person writes |
| Story replies, story mentions | Yes | IG, FB | `*_manage_messages` | On the `messages` webhook |
| Private reply to a comment | Restricted | IG, FB | `*_manage_comments` (FB adds `pages_messaging`) | Once per comment, 7 days, 750 an hour |
| Group messages, templates outside the window | No | | | |
| Publish image, video, reel, story, carousel | Yes | IG, FB | `*_content_publish` | JPEG; public URL; daily quota |
| Upload local media bytes | Restricted | FB | `instagram_content_publish` | Video only |
| Schedule, drafts on Instagram | No | | | ahpd keeps them |
| Edit a caption | No | | | Only `comment_enabled` |
| Delete media | Restricted | FB | `instagram_manage_contents` | Not carousel children or ads |
| List and read own media, stories | Yes | IG, FB | `*_basic` | 10,000 media; stories while live |
| Read, reply, hide, delete comments | Yes | IG, FB | `*_manage_comments` | Public account for webhooks |
| Mentions and tags | Yes | IG, FB | `*_manage_comments` | No story mentions here |
| Like, unlike | Restricted | FB | `instagram_manage_engagement` | 50 in 5 seconds |
| Hashtag search | Restricted | FB | Public Content Access | 30 a week |
| Business discovery | Restricted | FB | `instagram_basic`, review | |
| Follow, unfollow, follower lists, people search | No | | | |
| Account and audience insights | Yes | IG (subset), FB | `*_manage_insights` | 100 followers; 48-hour lag |
| Media insights | Yes | IG (subset), FB | `*_manage_insights` | Stories 24 hours; 2 years kept |
| Live broadcast and comments | Restricted | FB | `instagram_content_publish`, `instagram_manage_comments` | |
| Personal accounts | No | | | |

## The ways to reach it

| Way | What it covers | Reliability | Upkeep | Policy |
| --- | --- | --- | --- | --- |
| **A. A dedicated `@ahpd/instagram` plugin on the official API** | Everything in the matrix: webhooks, the messaging inbox, events, scheduled posts, capability checks | High. Versioned API, 2-year version life | One Graph client, a version bump about twice a year, changelog reading | Allowed. Own-account use needs no App Review |
| **B. The Activepieces piece in `@ahpd/activepieces`** | 26 actions on Facebook Login only. No webhooks, no inbox, no events | Medium. The piece polls inside one tool call for up to 5 minutes | Low for actions; the piece changes when Activepieces changes it | Allowed. But OAuth2 is [deferred](../plans/plugin/50-a-connector-plugin-runs-activepieces-pieces/deferred.md) in ahpd, so it does not run today |
| **C. Meta's `facebook-nodejs-business-sdk`** inside plugin A | Typed classes for `IGUser`, `IGMedia`, `IGComment` and the Instagram Login variants | High | A large generated package, centred on ads, that moves with each version | Allowed |
| **D. A private API (`instagrapi`, `instagram-private-api`)** | What the app does: follow, people search, DMs to anyone | Low. Checkpoints, challenges, device state. `instagram-private-api` had no release since 2024-03 | High, and unpaid work after each app change | Against Instagram's terms on automated access. Risks the account. Not for a shipped plugin |
| **E. Browser automation** | The same as D | Lowest | Highest | The same as D |

- A is the way the WhatsApp plugin already works.
  It is the only way that gives the inbox, the events and the checks this project needs.
- B stays useful for a person who wants one action today and already has a token. It does not replace A.
- C is not needed: the WhatsApp plugin's thin `fetch` client covers the same calls with less weight.
- The Activepieces piece is a good code reference for A. Its `package.json` carries no `license` field, so check the Activepieces repository's license before copying code from it.
