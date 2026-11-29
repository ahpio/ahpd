---
title: An ACP catalog case lists a folder twice on Windows
status: open
date: 2026-11-29
severity: minor
blocks: []
refs:
  - "[code://packages/agent-acp/test/agent-acp-catalog.test.ts#L1013-L1024](../../packages/agent-acp/test/agent-acp-catalog.test.ts#L1013-L1024) - the case and the folders it expects to be asked"
  - git://07a525a4f - main at the first sighting
  - git://3dab832f4 - main at the second sighting
---

## Symptom

On 2026-11-29, `check-windows` on main failed twice in job `windows (1/4)`: run 46249518382 at `07a525a4f`, and run 46252006879 at `3dab832f4`.
Both commits change only `.project` files.
The case `the folder a record lists > finds a session recorded in another folder by listing that folder` failed at line 1023.
It expected the folders `a` and `tree` to be asked, and the agent was asked `a`, `tree` and then `a` again.
Run 46250609824 at `5ccfae62e`, between the two, passed.

## Cause

Not known.

## Impact

`check-windows` fails at random on main and on any PR.

## Next

- Find what asks a folder again after the session is found.
- Record each new sighting here with its run and job.
