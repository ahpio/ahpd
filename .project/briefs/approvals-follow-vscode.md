---
title: Approvals follow VS Code
created: 2026-12-01
refs:
  - git://da2af9b01 - ahpd main when the facts were checked, release 0.16.0 and later merges
  - git://9f04a0193e28 - VS Code main when the facts were checked
  - "git://9c22f1297800 - VS Code: Allow Once is the first option of the fallback confirmation"
  - "git://087d768730a4 - VS Code: a change of permissions approves the pending confirmations it now allows"
  - "git://53f9a544ee78 - VS Code: a fetch grant keeps the host and the port"
  - "git://7e483f934914 - VS Code: a fetch grant keeps a scheme other than https"
  - "git://0ad0170ab342 - VS Code: `Mcp` rules, with the MCP server and tool names on a request"
  - "[code://packages/sdk/src/host/permissions.ts#L32-L42](../../packages/sdk/src/host/permissions.ts#L32-L42) - `CONFIRMATION_OPTIONS`, with the session grant first"
  - "[code://packages/sdk/src/host/permissions.ts#L563-L580](../../packages/sdk/src/host/permissions.ts#L563-L580) - the scoped options, which put Allow Once first already"
  - "[code://packages/sdk/src/host/permissions.ts#L660-L668](../../packages/sdk/src/host/permissions.ts#L660-L668) - the fetch grant, made from `url.hostname`"
  - "[code://packages/sdk/src/access/permissionrules.ts#L224-L242](../../packages/sdk/src/access/permissionrules.ts#L224-L242) - a `WebFetch` rule matched by VS Code's URL approval"
  - "[code://packages/sdk/src/host/chatactions.ts#L2298-L2323](../../packages/sdk/src/host/chatactions.ts#L2298-L2323) - a grant or Allow All is kept, and no other pending call is asked again"
  - "[code://packages/sdk/src/host/spawn.ts#L647-L655](../../packages/sdk/src/host/spawn.ts#L647-L655) - `mcpToolName`, what follows the last `__`"
  - "[plans/host/20261121-0524-the-small-vscode-main-fixes/plan.md](../plans/host/20261121-0524-the-small-vscode-main-fixes/plan.md) - its answer: the tool name less its `mcp__<server>__` prefix"
  - "[ideas/the-host-answers-a-tool-question-from-a-kept-approval.md](../ideas/the-host-answers-a-tool-question-from-a-kept-approval.md) - the idea of answering a question from a kept approval"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/sessionPermissions.ts#L74-L83 - the fallback options, Allow Once first
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/sessionPermissions.ts#L1092-L1100 - the fetch grant, made from `url.host`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentSideEffects.ts#L370 - a root, session or chat config change starts the check of pending confirmations
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentSideEffects.ts#L1852-L1910 - the pending confirmations, checked one at a time and approved where policy now allows
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/claude/claudeAgentSession.ts#L139-L142 - the server name as the Claude SDK writes it in a tool name
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/claude/claudeAgentSession.ts#L1361-L1373 - `mcpToolName`, the tool name less `mcp__<server>__`
---

# Approvals follow VS Code

Softov wants ahpd's tool approvals to take four fixes that VS Code made after 0.16.
The default button of a fallback question approves one call only.
A grant or Allow All approves the questions that wait and that it now covers.
A fetch grant names the port it was given for.
An `Mcp(<server>/<tool>)` rule matches a tool whose name holds `__`.

## What others do

VS Code main at `9f04a0193e28`:

| Fix | Commit | What VS Code does |
| --- | --- | --- |
| Allow Once first | `9c22f1297800` | The fallback options list Allow Once, then Allow in this Session, then Skip. A client makes the first approve option its default button. Shell, URL, read and write questions listed Allow Once first already. |
| Pending questions | `087d768730a4` | A change of the root, session or chat config checks every pending confirmation again, one at a time. Each one that policy now allows is approved, with `decisionSource: 'host_policy'`. |
| Pending questions, the exceptions | `087d768730a4` | A managed ask and an ask that needs a person stay pending. A client tool's confirmation stays the client's. A newer change cancels a check in flight. |
| The port | `53f9a544ee78`, `7e483f934914` | A session or Always Allow fetch grant, and its label, use `url.host`, the host with its port. The scheme stays for a URL that is not https. |
| MCP names | `0ad0170ab342` | Claude finds the server whose `mcp__<server>__` prefix the tool name has, where exactly one matches. `mcpToolName` is the rest of the name after that prefix. |

The server name in the prefix is the configured name with each character outside `[a-zA-Z0-9_-]` replaced by `_`, as the Claude SDK writes it.

## What ahpd has today

- `CONFIRMATION_OPTIONS` lists Allow in this Session first, and its comment says "first" ([`code://packages/sdk/src/host/permissions.ts#L32-L42`](../../packages/sdk/src/host/permissions.ts#L32-L42)).
- The scoped options of a shell, URL, read or write question put Allow Once first already ([`code://packages/sdk/src/host/permissions.ts#L563-L580`](../../packages/sdk/src/host/permissions.ts#L563-L580)).
- An answer that picks a grant keeps the grant, and an Allow All turns on the session's `autoApprove` ([`code://packages/sdk/src/host/chatactions.ts#L2298-L2323`](../../packages/sdk/src/host/chatactions.ts#L2298-L2323)).
- No code checks the other pending confirmations after that: each one waits for its own answer.
- The fetch grant is made from `url.hostname`, so the port is dropped ([`code://packages/sdk/src/host/permissions.ts#L660-L668`](../../packages/sdk/src/host/permissions.ts#L660-L668)).
- A `WebFetch` rule with no port matches the default port only ([`code://packages/sdk/src/access/permissionrules.ts#L224-L242`](../../packages/sdk/src/access/permissionrules.ts#L224-L242)).
- So a grant given for `http://localhost:3000/x` is `WebFetch(http://localhost)`.
  It does not match `http://localhost:3000/x`, and it matches `http://localhost/x`.
- The last fact was checked by a run of `matchesPermissionRule` on a build whose URL matching code is the same as at `da2af9b01`.
- `mcpToolName` is what follows the last `__` of the tool name ([`code://packages/sdk/src/host/spawn.ts#L647-L655`](../../packages/sdk/src/host/spawn.ts#L647-L655)).
- The plan that built it answers "the tool name less its `mcp__<server>__` prefix" ([plans/host/20261121-0524-the-small-vscode-main-fixes](../plans/host/20261121-0524-the-small-vscode-main-fixes/plan.md)).
- So `mcp__srv__get__item` gets `item`, and a rule `Mcp(srv/get__item)` does not match it.

## Who writes

- `packages/sdk/src/host/permissions.ts`: `beorn/main` adds 13 lines in `16f258dbe`, "an access rule can say ask, and its ask outranks Allow All".
  That ask is answered as a managed ask, so the check of pending confirmations must leave it pending.
- `packages/sdk/src/host/chatactions.ts`: `beorn/main` changes 20 lines.
  `host/20261128-2009-a-plugin-is-held-to-its-grants` and `host/20261128-2009-archive-and-agent-off-sleep` are built and wait for review.
- `packages/sdk/src/host/spawn.ts`: `beorn/main` changes 194 lines, and `acp/20261128-2009-an-acp-agent-shows-its-own-work` has an unmerged branch.
  None of them changes the `mcpToolName` lines.
- `packages/sdk/src/access/permissionrules.ts`: no branch and no open plan changes it.

## The change

- The fallback options list Allow Once first, then Allow in this Session, then Skip, and the comment says so.
- When the root, session or chat config changes, the host checks each pending confirmation of its own again.
- Each pending confirmation that a rule or Allow All now allows is approved, as policy approves it.
- A managed ask, an ask that needs a person and a client tool's confirmation stay pending.
- A newer config change stops a check in flight.
- A fetch grant and its label use `url.host`, so the grant keeps the port.
- `mcpToolName` is the tool name less its `mcp__<server>__` prefix, with the server name written as the Claude SDK writes it.

## Questions for the plan

- The plan must ask Softov whether a managed ask that comes from an access rule stays pending after a grant.

## Open points

- Not checked: which backends other than Claude name an MCP tool `mcp__<server>__<tool>`.
- Not checked: whether a pending confirmation that a backend asked, and not this host, can be answered by the host for every backend.
