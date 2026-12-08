---
title: A grant can be taken back - deferred
date: 2026-12-08
---

ahpd serves what a client needs, and the screens are ahpw's to draw.

| What | Why it waits | Where it goes |
| --- | --- | --- |
| A notice under the plugin page's head, with *Allow*, when the row has `ungranted` | ahpw draws it | an ahpw plan, after this one |
| The plugins list marks a row that has `ungranted` as waiting for a grant, not *Ready* | ahpw draws it | the same ahpw plan |
| *Remove* beside each grant of the entry, with a confirm, sending `x-ahpd/plugins/revoke` | ahpw draws it | the same ahpw plan |
| `ahpd plugin revoke` at the terminal | Not asked; the answers name a client | unplanned |

## What ahpw reads and sends

The row is the `x-ahpd-plugins://` record of one plugin, by its `id`.

| Row field | What ahpw does with it |
| --- | --- |
| `ungranted` | Absent, or the grants the manifest asks for and the entry does not give. Present means the notice on the page and the mark in the list. |
| `manifest.grants` | What the plugin asks for. A grant in this list is one the plugin needs, so the *Remove* confirm says it stops what the plugin does with it. |
| `spec.grants` | What the entry gives, as written. Each one is a *Remove* button. |
| `alerts` | The load's line is one alert; it names the page, so ahpw may hide it while the notice shows. |

*Allow* sends `x-ahpd/plugins/grant` with `{ id }`.
The answer is `{ id, granted, restart }`.

*Remove* sends `x-ahpd/plugins/revoke` with `{ id, grants: [grant] }`, after the person confirms.
The answer is `{ id, revoked, restart }`, with `ungranted` when the manifest asks for a revoked grant.

| Answer or error | What ahpw shows |
| --- | --- |
| `restart: true` | The grant still works until the daemon restarts: the plugin holds a port. Offer the restart. |
| `ungranted` | The notice comes back, as the next row says too. |
| -32602 | The message as it is. It names a grant that covers the one asked, such as `session:*`. |
| -32009 | The caller lacks `plugin:install`. Hide both buttons for a reader whose `x-ahpd/me` grants do not hold it. |
