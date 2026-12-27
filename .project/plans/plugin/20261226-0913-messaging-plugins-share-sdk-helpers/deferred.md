---
title: Messaging plugins share four helpers from the SDK - deferred
date: 2026-12-26
---

The brief puts the messaging store's move in a change of its own.

| What | Why it waits | Where it goes |
| --- | --- | --- |
| `markSeen` in `@ahpd/messaging` keeps its ids through `seenIds`, so old ids are dropped | It changes the messaging store's records, and the brief makes it its own change | unplanned |
| The minute meter on the limiter | The meter sums amounts per calendar minute, which a usage limit reads; nothing gains from the move yet | unplanned |
