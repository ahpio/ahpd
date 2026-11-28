---
title: A large snapshot does not close its client
created: 2026-11-28
refs:
  - git://6e9bf9a94 - main when the facts were checked
  - "[code://packages/sdk/src/rpc.ts#L163-L185](../../packages/sdk/src/rpc.ts#L163-L185) - `behind` and `send`, which close a client whose whole queue is past the limit"
  - "[code://packages/sdk/src/host/limits.ts#L25](../../packages/sdk/src/host/limits.ts#L25) - `CLIENT_QUEUE_BYTES`, 16 MB"
---

# A large snapshot does not close its client

A client that reads a large session stays connected.
Today a snapshot larger than the client's queue limit closes the client on the next message.
The client reconnects, reads the same snapshot, and is closed again.
The goal: a client is closed only when it stops reading, not because one message was large.

## What ahpd has today

- Before each send, `behind` at `rpc.ts:163-167` reads what the socket has not handed over yet and compares it with the limit.
- The limit is `CLIENT_QUEUE_BYTES`, 16 MB (`limits.ts:25`), unless the root config sets `clientQueueBytes`.
- A 30 MB snapshot is one message. After it is written, the socket holds 30 MB.
  The next send then sees a client past the limit and closes it (`rpc.ts:172-183`), even while the client reads.

## Who writes

No open PR on ahpio/ahpd and no other session's worktree changes `packages/sdk/src/rpc.ts` at 6e9bf9a94.

## The change

- The peer keeps the size of each message it writes.
- A client is behind when what waits behind the message it is reading now is past the limit. The message in flight does not count, however large.
- A client that stops reading still fills the queue behind that message, and is closed as today.
