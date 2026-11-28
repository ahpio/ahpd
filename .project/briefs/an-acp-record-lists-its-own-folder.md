---
title: An ACP record lists its own folder
created: 2026-11-28
refs:
  - git://6e9bf9a94 - main when the facts were checked
  - "[code://packages/agent-acp/src/catalog.ts#L774](../../packages/agent-acp/src/catalog.ts#L774) - `session/list`, asked with no folder"
  - npm://@agentclientprotocol/sdk@1.8.0 - `ListSessionsRequest.cwd`, "filter sessions by working directory. Must be an absolute path."
---

# An ACP record lists its own folder

A thread an ACP agent ran in one record's folder is listed under that record, and resumes there.
Today two records on one account, such as two Codex records that share one Codex home, each list every thread of the account. A thread nobody recorded goes to whichever record lists it first, and a resume from the other record is refused.
The goal: a record with an absolute folder lists the threads in that folder, and a session ahpd recorded elsewhere is still found.

## What others do

ACP's `session/list` takes `cwd`, a filter by working directory that must be an absolute path.

## What ahpd has today

- `session/list` at `catalog.ts:774` is asked with a cursor only, so the server answers every session it holds.
- The host gives a session it has no record of to the first record that lists it.

## Who writes

No open PR on ahpio/ahpd and no other session's worktree changes `packages/agent-acp/src/catalog.ts` at 6e9bf9a94.

## The change

- A record whose folder is an absolute path, on a server that runs on this host, asks `session/list` with that folder as `cwd`. (Softov, 2026-11-28, chose "Own folder, plus recorded")
- A record with no folder, a relative one, or a server in a machine asks with no `cwd`, as today.
- A session ahpd recorded in another folder, such as a worktree, is found by listing its recorded folder on the record's own server.
- A native thread started outside every record's folder is listed by no record. That is the cost of the choice.
