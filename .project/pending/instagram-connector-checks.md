---
title: Check the Instagram connector and the WhatsApp fixes against Meta
plans:
  - plans/plugin/20261226-0913-an-instagram-account-is-a-connector/plan.md
---

# Check the Instagram connector and the WhatsApp fixes against Meta

The unit tests run against a fake Graph API. These checks need Softov's Business-type Meta app, a professional Instagram account with a role on it, and a daemon that Meta can reach over HTTPS.
Install the plugins with `ahpd plugin install @ahpd/messaging @ahpd/instagram`, and give the app the callback URL `https://<host>/plugins/instagram`.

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

## Last

1. Check whether the Live app with Standard Access needs Business Verification to receive webhooks.
   Write the answer in the Instagram plan's *Answers*.
