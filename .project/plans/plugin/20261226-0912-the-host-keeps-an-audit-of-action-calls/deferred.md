---
title: The host keeps an audit record of each connector action call - deferred
date: 2026-12-26
---

These parts of the brief wait for a decision or for another plan.

| What | Why it waits | Where it goes |
| --- | --- | --- |
| A reader of a connector reads its records without `audit:all` | It shows who acted on a shared connector, which opens identity. Softov chose `audit:self` instead, which reads a person's own records | [the audit:self plan](../20261226-1130-a-person-reads-their-own-audit-records/plan.md) covers a person's own; a shared connector's other records stay unplanned |
| A connector's view lists its last 50 records | The Instagram plugin draws it, once it exists | the Instagram plan |
| `via: 'automation'` for a scheduled tool call | The scheduled call is another lane's plan. It passes the caller through `ActionCall.caller` | the scheduled tool call plan |
| The access lines and the services plugin's `changes.jsonl` as kinds of this store | Each is its own change, as the brief's open point says | unplanned |
