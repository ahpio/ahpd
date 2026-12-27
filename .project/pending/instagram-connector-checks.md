---
title: Check the Instagram connector and the WhatsApp fixes against Meta
plans:
  - plans/plugin/20261226-0913-an-instagram-account-is-a-connector/plan.md
---

# Check the Instagram connector and the WhatsApp fixes against Meta

The unit tests run against a fake Graph API. These checks need Softov's Business-type Meta app, a professional Instagram account with a role on it, and a daemon that Meta can reach over HTTPS.
Install the plugins with `ahpd plugin install @ahpd/messaging @ahpd/instagram`, and give the app the callback URL `https://<host>/plugins/instagram`.

Status on 2026-12-27, which Softov chose to leave pending past the merge:

- Unified Login: checks 4 to 7 are not run: `instagram_send_message`, a private reply, ice breakers, and a reel from a local `.mp4`.
- Instagram Login and Facebook Login: no check is run. Neither setup has been tested against Meta.

## WhatsApp

1. Make two WhatsApp connectors with two Meta apps, A and B. Send a message to A's number.
   Pass: A's view shows `200 · Delivered`. Fail: B's view shows it, or A's shows `401`.
2. Set a connector's `files` to `session`, and ask an agent to send `/etc/hostname` with `whatsapp_send_file`.
   Pass: the call fails with `files_refused`. Fail: the file is sent.

## Instagram Login, pasted token

1. Make a connector with `login: instagram`, the app id, the app secret, a verify token and a token from "Generate token".
   Pass: the check is `ok`, and `accountId` and the username show on the connector. Fail: the check names an error.
2. Verify the callback URL in the App Dashboard with the verify token.
   Pass: Meta accepts it, and the view shows `200 · Verify OK`.
3. From another account, send the account a message. Pass: the inbox shows it, and the connector's responder answers.
4. Answer from the Instagram app on the phone. Pass: the inbox shows the reply as `app:instagram`, and the bot stops.
5. Ask an agent to send a flow question with 5 options. Pass: the phone shows 5 quick replies.
6. Comment on a post of the account. Pass: an automation on `instagram` / `comment` wakes, and `instagram_hide_comment` hides it.
7. Publish a JPEG with `instagram_publish_media` from a session attachment.
   Pass: the post appears, and `publication_published` fires with its permalink.
8. Publish a reel from a public `https:` URL. Pass: it appears within 5 minutes, or the job stays `publishing` and finishes later.
9. Set the connector's last refresh to 2 days ago in `instagram-accounts`, and restart the daemon.
   Pass: the token in the vault changes, and the check stays `ok`.

## Facebook Login

1. Make a connector with `login: facebook`, a Page token and `pageId`.
   Pass: the check is `ok`, and `accountId` is the account linked to the Page.
2. Delete a test post with `instagram_delete_media`. Pass: the post is gone.
3. Like a comment with `instagram_like`. Pass: the like shows on the phone.
4. Publish a reel from a local `.mp4` session attachment. Pass: the container is made with `upload_type=resumable`, and the reel appears.
5. Search a hashtag with `instagram_search_hashtag`, on an app with Public Content Access. Pass: media of the hashtag come back.
6. Read another business with `instagram_discover_business`. Pass: its profile and latest media come back.

## Unified Login

1. Done 2026-12-26: the connector opened on the token from API setup with unified login.
   Make a connector with `login: unified`, the Meta app id and secret, a verify token, and the token from API setup with unified login. Leave `accountId` empty.
   Pass: the check is `ok`, and names the account `me/assigned_instagram_accounts` lists.
2. Restart the daemon, and read the account's `subscribed_apps`.
   Pass: the plugin's `POST` was taken, and the app lists the fields the plugin asked for.
3. From another account, send the account a message. Pass: the delivery is signed with the Meta app's secret, and the view shows `200 · Delivered`.
   Fail: the view shows `401`, or the entry `id` is not the account id.
4. Answer that person with `instagram_send_message`. Pass: the message arrives through `POST graph.facebook.com/v27.0/{ig-id}/messages`.
5. Answer a comment with `instagram_send_private_reply`. Pass: the reply arrives in the commenter's inbox.
6. Set ice breakers with `instagram_set_ice_breakers`. Pass: Meta takes `{ig-id}/messenger_profile`.
7. Publish a reel from a local `.mp4` session attachment. Pass: Meta fetches it from the served URL.
8. Answer that person from the Instagram app on the phone. Pass: the echo arrives, and the conversation is taken over.
   Fail: no echo arrives, since the plugin does not ask for `message_echoes` on Unified Login; add it if `subscribed_apps` takes it.
9. Done 2026-12-27: text on 2026-12-26 after the id-escape fix, and a PNG from ahpw on 2026-12-27, which the phone showed. A direct message takes a PNG; only publishing is held to JPEG.
   Answer a person from ahpw, once with text and once with an image.
   Pass: the inbox shows each message once, as the sender in ahpw, and the conversation stays with its responder.
   Fail: a second copy shows as "Instagram app", or the bot pauses.
10. Done 2026-12-27: Softov, "reaction works". Whether Meta takes a reaction on the account's own message is still to note.
    React in ahpw to a message the person sent, then to one the account sent, with an emoji other than a heart.
    Pass: the phone shows the picked emoji on both. Fail: Meta answers "message id invalid or deleted", or the phone shows a heart.
    Write in the research note whether Meta takes a reaction on the account's own message, and any emoji.
11. Remove a duplicate that an older build kept, by hand: the plugin does not merge messages kept before 2026-12-26.
12. Call each Facebook Login extra with the Unified Login token: delete a media, like a comment, search a hashtag, discover a business, list live media.
   Try a resumable video upload too.
   Write which ones Meta serves in the plan's *Answers*, so the plugin can offer them on Unified Login.

## Request shapes no Meta page settles

1. Set ice breakers with `instagram_set_ice_breakers` on each setup, then remove them with an empty list.
   Pass: the questions show on the phone, then go. Fail: Meta refuses the path `me/messenger_profile` or the Page's, or the `DELETE` body.
2. With the Human Agent feature on the app, answer a person 2 days after they wrote, with `instagram_send_message` and `humanAgent: true`.
   Pass: the message arrives. Fail: Meta refuses `messaging_type: MESSAGE_TAG` with `tag: HUMAN_AGENT`.

## Last

1. Check whether the Live app with Standard Access needs Business Verification to receive webhooks.
   Write the answer in the Instagram plan's *Answers*.
