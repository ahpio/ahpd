---
title: Check the WhatsApp and Instagram account views against Meta
plans:
  - plans/plugin/20261226-2353-a-connector-shows-its-account/plan.md
---

# Check the WhatsApp and Instagram account views against Meta

The unit tests run against a fake Graph API.
These checks need a live connector of each setup, and a client that draws the `Image` kind from a resource URI.

## WhatsApp

1. Open a live WhatsApp connector, and read its row's `views.main.dataModel`.
   Pass: `phone` holds `verified_name`, `display_phone_number` and `quality_rating` as Meta sent them. Fail: the view shows an error line.
2. Read `profile` on the same row.
   Pass: it holds `about`, `address`, `description`, `email`, `websites` and `vertical` as the business profile has them. Fail: a field the WhatsApp Manager shows is missing.
3. Read `picture` and `pictureError`.
   Pass: `picture` is a `whatsapp-picture://` URI that ahpw draws, or `pictureError` names a size past 256 KiB.

## Instagram Login

1. Open a live `instagram` connector, and read `views.main.dataModel`.
   Pass: `profile` holds `user_id`, `username`, `name`, `followers_count`, `follows_count` and `media_count`. Fail: the view shows an error line.
2. Look for `biography` and `website` in `profile`.
   Pass: both are there when the account has them, which shows `graph.instagram.com/me` serves them. Fail: the daemon log shows a retry without them.
3. Read `picture`. Pass: it is an `instagram-picture://` URI that ahpw draws as the account's picture.

## Facebook Login and Unified Login

1. Open a live `unified` connector, and read `views.main.dataModel`.
   Pass: `profile` holds `id`, `username`, `name`, `biography`, `website`, `followers_count`, `follows_count` and `media_count`. Fail: the view shows an error line.
2. Read `picture`. Pass: it is an `instagram-picture://` URI that ahpw draws as the account's picture.
3. Repeat step 1 on a `facebook` connector. Pass: the same fields come back.
