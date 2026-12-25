---
title: How to start a session from a calendar
created: 2026-12-25
refs:
  - "[code://docs/sdk/AUTOMATIONS.md](../../docs/sdk/AUTOMATIONS.md) - the schedule and oneTime triggers"
  - "[code://docs/plugins/WEBHOOKS.md](../../docs/plugins/WEBHOOKS.md) - the header, bearer and graph schemes"
  - https://developers.google.com/apps-script/reference/calendar - Calendar in Apps Script
  - https://developers.google.com/calendar/api/guides/push - Google Calendar push notifications
---

# A session from a calendar

A meeting is about to start, or a calendar changes, and an agent prepares notes, sums up a document or books what is needed.
ahpd has no calendar plugin, so there are four ways, from simple to complete.

| Way | Starts | Needs |
| --- | --- | --- |
| A one-time automation | Once, at a time you know | Nothing outside ahpd |
| A daily schedule that reads the calendar | Each morning, for the whole day | A calendar MCP server in the session |
| An Apps Script that posts meetings before they start | Some minutes before each meeting | A Google account |
| A calendar push channel | When any event changes | A public URL, and renewal of the channel |

## 1. A one-time automation

For one meeting you know about, such as a review on 2027-01-04 at 09:00 in Berlin, run at 08:45.

`~/.config/ahpd/automations/prep-q1-review.md`:

```markdown
---
title: Prepare the Q1 review
enabled: true
session:
  provider: claude
  workingDirectories:
    - file:///work/reports
triggers:
  - id: t1
    kind: oneTime
    runAt: "2027-01-04T08:45:00+01:00"
---

The Q1 review starts at 09:00. Read the reports in this folder and write `q1-review-notes.md` with the five numbers that changed most and why.
```

Quote `runAt`, so YAML keeps it as text and does not read it as a date.
The automation runs once, and its trigger is then spent.
A daemon that was off at 08:45 runs it when it starts, or never with `misfirePolicy: skip`.

## 2. A daily schedule that reads the calendar

`~/.config/ahpd/automations/daily-meeting-prep.md`:

```markdown
---
title: Prepare today's meetings
enabled: true
session:
  provider: claude
target:
  kind: previousSession
triggers:
  - id: t1
    kind: schedule
    title: Weekdays at 07:30
    schedule:
      expression: 30 7 * * 1-5
      timeZone: Europe/Berlin
---

List today's meetings with the calendar tool. For each one with other people, write three lines: who comes, what was said the last time, and what to ask.
```

`previousSession` keeps one session, so the agent remembers yesterday's notes.

## 3. An Apps Script posts meetings before they start

The script runs every five minutes and posts each meeting that starts in the next 15 minutes, once.

```js
const URL = 'https://hooks.example.com/plugins/webhook/calendar-bot';

function sendSoonMeetings() {
  const props = PropertiesService.getScriptProperties();
  const token = props.getProperty('AHPD_TOKEN');
  const now = new Date();
  const soon = new Date(now.getTime() + 15 * 60 * 1000);
  for (const event of CalendarApp.getDefaultCalendar().getEvents(now, soon)) {
    const key = `sent-${event.getId()}-${event.getStartTime().getTime()}`;
    if (props.getProperty(key)) continue;
    const text = [
      `Meeting: ${event.getTitle()}`,
      `Starts: ${event.getStartTime().toISOString()}`,
      `Guests: ${event.getGuestList().map((g) => g.getEmail()).join(', ')}`,
      '',
      event.getDescription(),
    ].join('\n');
    UrlFetchApp.fetch(URL, {
      method: 'post',
      contentType: 'application/json',
      headers: { Authorization: `Bearer ${token}` },
      payload: JSON.stringify({ thread: `meeting-${event.getId()}`, text }),
    });
    props.setProperty(key, '1');
  }
}
```

The connector is a bearer bot connector, as in [session-from-email.md](session-from-email.md#1-the-bot-connector), with the id `calendar-bot`.
The thread is the event id, so a meeting that repeats every week talks to the same chat.

## 4. A calendar push channel

Google Calendar sends a call when anything in a calendar changes.
The call has no body, and puts the `token` you set on the channel in `X-Goog-Channel-Token`.
That is the `header` scheme.

`~/.config/ahpd/connectors/gcal.json`:

```json
{
  "id": "gcal",
  "adapter": "webhook",
  "owner": "host",
  "config": {
    "automation": "calendar-changed",
    "auth": "header",
    "header": "x-goog-channel-token",
    "secret": { "$secret": "host:connector/gcal/secret" },
    "match": { "headers.x-goog-resource-state": "exists" }
  }
}
```

The channel, made with a Google token that may read the calendar:

```bash
curl -X POST 'https://www.googleapis.com/calendar/v3/calendars/primary/events/watch' \
  -H "Authorization: Bearer $GOOGLE_TOKEN" -H 'content-type: application/json' \
  -d '{ "id": "ahpd-gcal-1", "type": "web_hook",
        "address": "https://hooks.example.com/plugins/webhook/gcal",
        "token": "<the same secret>" }'
```

`match` skips the first `sync` call and lets `exists` through.
The call says only that something changed, so the agent reads the calendar with a calendar tool to find what.

An Outlook calendar works the same way through a Graph subscription on `me/events`, with the `graph` scheme of [session-from-email.md](session-from-email.md#outlook-or-microsoft-365-a-graph-subscription).

## What is missing

- No calendar trigger in ahpd, such as "N minutes before an event", with the event in the prompt.
- No Google Calendar piece: the Activepieces plugin does not do OAuth2 or triggers yet.
- A push channel and a Graph subscription expire, and nothing in ahpd renews them.
