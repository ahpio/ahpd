---
title: The Working Set keeps and undoes an agent's edits
created: 2026-12-01
refs:
  - git://da2af9b01 - the commit of ahpd the facts were checked at, origin/main after 0.16.0
  - git://9f04a0193e28 - the commit of VS Code main the reference facts were checked at
  - git://661626d0e72f - VS Code's 1.148.0 tag, checked for which windows read the Working Set
  - git://3ea41c41c1bf - VS Code adds the Working Set changeset, with Accept Changes and Discard Changes
  - git://74481a315e40 - Keep and Undo for files a session created, and Keep runs one at a time
  - git://6b27fdc47eb5 - Keep and Undo in the session working set of an editor window
  - git://bc3004a18a7f - a session's chat outside the Agents window shows its changes as the input's working set
  - git://61617510d99b - the editor review leaves a file undecided; the host says what is kept or undone
  - git://08e8bbfca63e - a Keep covers the chat that recorded it, and the copies a fork holds
  - git://e4dd32ba28c4 - a file is listed once when its edits spell its path two ways
  - git://d5b3834b4da7 - Undo across the folders of a multi-root workspace
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/changesetUri.ts#L119-L146 - the `working-set` kind, kept out of a chat's catalogue
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/changesetUri.ts#L444-L466 - the session channel's Session Changes and Working Set entries
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/agentHostChangesetOperationService.ts#L16-L21 - VS Code's operation ids
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostAcceptChangesOperationProvider.ts#L28-L39 - Accept Changes, on a file or a range of the Working Set
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/sessions/providers/agentHost/AGENT_HOST_SESSIONS_PROVIDER.md#L146-L150 - what Discard Changes does on each changeset, the Working Set among them
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/chat/browser/agentSessions/agentHost/agentHostEditReview.ts#L232-L247 - the editor review, whose Keep and Undo ask the host
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/chat/browser/agentSessions/agentHost/agentHostEditReview.ts#L312-L318 - the review reads the session's Working Set from any host
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/chat/browser/agentSessions/agentHost/agentHostSessionHandler.ts#L1617-L1618 - the review is on only with `chat.editor.workingSet.enabled`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/chat/browser/agentSessions/agentHost/agentHostSessionInputPills.ts#L1428-L1438 - the input's working set, for a Copilot provider only
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/chat/common/constants.ts#L166 - `chat.editor.workingSet.enabled`
  - "[code://UPSTREAM.md#L81-L83](../../UPSTREAM.md#L81-L83) - Pass 8's open Changesets box, which this brief answers"
  - "[code://packages/sdk/src/sessions/changes.ts#L416-L541](../../packages/sdk/src/sessions/changes.ts#L416-L541) - ahpd's operations: `commit`, `discard`, `stage`, `unstage`, `revert`, `prepare-pull-request`, `create-pr`, `checkout`"
  - "[code://packages/sdk/src/sessions/changes.ts#L570-L576](../../packages/sdk/src/sessions/changes.ts#L570-L576) - what each turn changed, held in memory"
  - "[code://packages/sdk/src/sessions/changes.ts#L893-L905](../../packages/sdk/src/sessions/changes.ts#L893-L905) - `capturedFor`, the sides an operation on a captured scope reads"
  - "[code://packages/sdk/src/sessions/changes.ts#L2011-L2046](../../packages/sdk/src/sessions/changes.ts#L2011-L2046) - `discard` restores from Git, `revert` writes the whole `before` side back"
  - "[code://packages/sdk/src/sessions/changes.ts#L1555-L1585](../../packages/sdk/src/sessions/changes.ts#L1555-L1585) - the session's scopes: Session Changes, This Turn, Between Two Turns"
  - "[code://packages/sdk/src/host/changesets.ts#L124-L127](../../packages/sdk/src/host/changesets.ts#L124-L127) - a scope's URI on the session channel"
  - "[code://.project/plans/host/20261124-0942-a-changeset-file-says-it-is-being-edited/plan.md](../plans/host/20261124-0942-a-changeset-file-says-it-is-being-edited/plan.md) - the nonces and the editing mark that Keep and Undo check, built"
---

# The Working Set keeps and undoes an agent's edits

VS Code's host has a Working Set changeset: the agent's edits that the person has not kept yet.
Its Accept Changes keeps a file's edits, and its Discard Changes undoes only the agent's edits since the last keep.
An editor window's Keep and Undo run these two operations on the host.
ahpd has no Working Set, and its `revert` writes back the whole file the agent found.
The goal is VS Code's Working Set on ahpd, so Keep and Undo in a window keep the person's own changes.
It also answers the Pass 8 box in `UPSTREAM.md`, to map ahpd's operation ids to VS Code's where the act is the same.

## What others do

All facts are VS Code's at `9f04a0193e28`.

### The host

- The session channel advertises a `working-set` changeset, labelled "Working Set", beside Session Changes. It is not projected into a chat's catalogue.
- It lists the tool edits that are not kept yet. Changes made outside the recorded edits, such as the person's, go into the file's baseline, so only tool edits show.
- `accept-changes`, "Accept Changes", is offered on a file or a range of the Working Set. It records the file's current content as kept, and the file leaves the Working Set until the agent edits it again.
- `discard-changes` on the Working Set undoes only the edits made since the file was last kept. Kept edits and the person's own changes stay.
- A file the session created is deleted by an undo, with later changes to it.
- Both run one at a time per channel. Each checks that the file's records are still the ones the client saw.
- A Keep covers the chat that recorded it and the copies a fork holds. Undo works when one chat has edits not kept.
- A file whose edits spell its path two ways is listed once.
- Undo works across the folders of a multi-root workspace, and leaves a file of the same name in another folder alone.
- VS Code's operation ids are `merge`, `checkout`, `commit`, `sync`, `discard-changes` and `accept-changes`, with `create-pr` and `prepare-pull-request`.

### The windows

- An editor window reviews the session's Working Set in the editor, with the editor's Keep and Undo. It reads the Working Set from any host.
- That review is on only with `chat.editor.workingSet.enabled`, which is off by default, and with Keep and Undo on in the person's review choices.
- The review no longer marks a file undone on its own. The host decides what is kept or undone.
- A session's chat in an editor window can show the Working Set above its input. It does so only for a `copilotcli` or `copilot` provider.
- The Agents window keeps its Changes pill and never shows the input's working set.
- A host without Accept Changes but with Session Changes gets an input that keeps files itself.
- The 1.148.0 tag has the editor review and the Copilot check on the input, as main has.

## What ahpd has today

- No file in `packages/` names `working-set` or `accept-changes`.
- ahpd's operations are `commit`, `discard`, `stage`, `unstage`, `revert`, `prepare-pull-request`, `create-pr` and `checkout` ([`code://packages/sdk/src/sessions/changes.ts#L416-L541`](../../packages/sdk/src/sessions/changes.ts#L416-L541)).
- The session's scopes are Uncommitted Changes, Branch Changes, Session Changes, This Turn and Between Two Turns ([`code://packages/sdk/src/sessions/changes.ts#L1555-L1585`](../../packages/sdk/src/sessions/changes.ts#L1555-L1585)), on the session channel ([`code://packages/sdk/src/host/changesets.ts#L124-L127`](../../packages/sdk/src/host/changesets.ts#L124-L127)).
- What each turn changed is held in memory, per session and turn ([`code://packages/sdk/src/sessions/changes.ts#L570-L576`](../../packages/sdk/src/sessions/changes.ts#L570-L576)). Session Changes reads the Git checkpoints first.
- `discard` restores a file of Uncommitted Changes from `HEAD`. `revert` writes the whole `before` side of a captured file back, or removes a file the scope created ([`code://packages/sdk/src/sessions/changes.ts#L2011-L2046`](../../packages/sdk/src/sessions/changes.ts#L2011-L2046)).
- So `revert` loses a change the person made to that file after the agent.
- A file row has a nonce, and a file being edited is marked, from plan `host/20261124-0942-a-changeset-file-says-it-is-being-edited`. That plan is built and waits for review.
- The ids that do the same act as VS Code's:

| ahpd | VS Code | The difference |
| --- | --- | --- |
| `commit` | `commit` | None. |
| `checkout` | `checkout` | None. |
| `create-pr`, `prepare-pull-request` | `create-pr`, `prepare-pull-request` | None. |
| `discard` on Uncommitted | `discard-changes` on Uncommitted | None: both restore the file from Git. |
| `revert` on Session and This Turn | `discard-changes` on Session and Turn | VS Code undoes only the tool edits and keeps other changes. ahpd writes the whole file back. |
| `stage`, `unstage` | none | ahpd's own. |
| none | `merge`, `sync`, `accept-changes` | VS Code's own. |

## Who writes

- The fork's `beorn/main` changes `changes.ts`. Its commit `d17130bbf` removes the per-turn Git checkpoint capture, and `535303cf5` holds the baseline as a tree with no ref. ahpd does not have either.
- Plan `host/20261124-0942-a-changeset-file-says-it-is-being-edited` changes `changes.ts`, and this change builds on its nonces.
- The brief *Branch Changes picks its base* changes the Branch scope in `changes.ts`.
- The brief *A chat's folders change, and each folder has its own Git* changes the turn changesets of a session of several folders.
- The brief *The small VS Code fixes after 0.16* changes a chat's changeset catalogue in `changesets.ts`.
- ahpapp's `src/useSession.ts` invokes `revert` by its id, at ahpapp `edd4e3a`. ahpw invokes none of these ids, at ahpw `d452be4`.

## The change

- The session channel advertises a `working-set` changeset, "Working Set", with the agent's edits that are not kept yet.
- Changes the person made outside the agent's edits are in the file's baseline, so the Working Set shows only the agent's edits.
- `accept-changes` on a file keeps the file's current content. The file leaves the Working Set until the agent edits it again.
- `discard-changes` on a file of the Working Set undoes only the agent's edits since the last keep. Kept edits and the person's own changes stay. A file the session created is removed.
- Both check the file's nonce, and run one at a time per channel.
- ahpd uses VS Code's ids `accept-changes` and `discard-changes` (Softov, 2026-12-01).
- ahpd's old ids, `discard` and `revert`, stay as aliases until ahpapp moves to the new ids (Softov, 2026-12-01).
- An editor window of VS Code 1.148 or main uses the Working Set against ahpd, when `chat.editor.workingSet.enabled` is on.
- The input's working set does not use it for an ahpd session, since it shows only for Copilot's provider.
- The Agents window does not use it. ahpw can use it.

## Questions for the plan

- The plan must ask Softov whether the kept state survives a restart of the host.

## Open points

- Not checked: whether ahpd's operation targets take a range, which VS Code's Accept Changes and Discard Changes offer.
- Not checked: the provider name of an ACP record made from ahpd's `copilot` preset. A `copilot` provider would also get the input's working set.
