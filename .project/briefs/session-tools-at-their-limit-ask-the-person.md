---
title: Session tools at their limit ask the person
created: 2026-12-01
refs:
  - git://da2af9b01 - ahpd main when the facts were checked, release 0.16.0 and later merges
  - git://9f04a0193e28 - VS Code main when the facts were checked
  - "git://873f8bca91f6 - VS Code: a session tool at an orchestration limit asks the person"
  - "git://c5f38fb638a9 - VS Code: per-session sliding limits in `sessionActionLimiter.ts`"
  - "[code://packages/sdk/src/host/tooling.ts#L1415-L1468](../../packages/sdk/src/host/tooling.ts#L1415-L1468) - the counts per budget, and `room`, which refuses at once"
  - "[code://packages/sdk/src/host/tooling.ts#L2395-L2425](../../packages/sdk/src/host/tooling.ts#L2395-L2425) - a send is counted after it is delivered, with no reservation"
  - "[code://packages/sdk/src/host/tooling.ts#L2428-L2445](../../packages/sdk/src/host/tooling.ts#L2428-L2445) - a session is counted the same way, and the spawn depth refused"
  - "[code://packages/sdk/src/host/asking.ts#L1-L23](../../packages/sdk/src/host/asking.ts#L1-L23) - the questions a host tool asks a person and waits on"
  - "[code://packages/sdk/src/host/shellauth.ts#L243-L255](../../packages/sdk/src/host/shellauth.ts#L243-L255) - `unattended`: autopilot or auto-reply, where a question waits for nobody"
  - "[code://packages/sdk/src/tools/session.ts#L851](../../packages/sdk/src/tools/session.ts#L851) - `deferLoading` on `set_workspace`, one of the five tools that have it"
  - "[code://UPSTREAM.md#L40-L41](../../UPSTREAM.md#L40-L41) - Pass 8, the open boxes on per-session limits and `deferLoading`"
  - "https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/orchestrationLimitGate.ts#L48-L114 - the gate: wait, ask, or refuse, and one question per limit"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/orchestrationLimitGate.ts#L158-L196 - the question and its three options
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/sessionActionLimiter.ts#L46-L90 - reservations, Allow More and Allow Unlimited
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/sessionActionLimiter.ts#L134-L139 - the refusal, with the calls in progress
  - "https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/sessionServerTools.ts#L293-L371 - the ten session tools, each with `deferLoading: true`"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/sessionServerTools.ts#L2501 - the gate asks only where the chat can ask a person
---

# Session tools at their limit ask the person

Softov wants a session tool at its limit to ask the person in the chat, as VS Code's host does, instead of failing at once.
Today `create_session`, `create_chat` and `send_message` throw "Refusing to ..." when their budget is full, and the agent sees only the error.
The same brief gives `deferLoading: true` to the session tools that lack it.

## What others do

VS Code main at `9f04a0193e28`:

- When `create_session`, `create_chat` or `send_message` reaches its limit, the host asks in the calling chat.
- The question offers "Allow 100 More", "Allow for This Session" and "Don't Allow", with the limit's own count in the first.
- "Allow 100 More" grants exactly that many more, and "Allow for This Session" lifts the limit until the host restarts.
- Calls that wait at one limit of one session share one question.
- A waiting call goes ahead only while its own turn runs.
  When the asking chat's turn ends, or a new turn starts, the question ends and waiting calls of other chats ask again.
- A call reserves room before it acts.
  When only calls in progress fill the limit, a call waits for one to finish instead of asking.
- In Autopilot, with auto-reply on, or with no running turn, the call is refused as before.
- A "Don't Allow" refusal ends with "Do not retry unless the user asks you to."
- An allowed call adds `userAllowedMore` to its result, a sentence that says what the person allowed.
- The refusal also counts the calls in progress.
- Turning the limits off ends every open question.
- All ten session tools carry `deferLoading: true`: `list_sessions`, `get_current_session`, `set_workspace`, `create_session`, `list_models`, `rename_chat`, `archive_chat`, `send_message`, `get_session_context` and `delete_session`.

## What ahpd has today

- A budget counts sessions, chats and messages over a one-hour window, per session tree by default or per session ([`code://packages/sdk/src/host/tooling.ts#L1415-L1468`](../../packages/sdk/src/host/tooling.ts#L1415-L1468)).
- `room` throws "Refusing to ..." at once when the budget is full, and asks nobody.
- A send is counted after it is delivered, and a session after it is made, so nothing is reserved while a call runs ([`code://packages/sdk/src/host/tooling.ts#L2395-L2425`](../../packages/sdk/src/host/tooling.ts#L2395-L2425), [`code://packages/sdk/src/host/tooling.ts#L2428-L2445`](../../packages/sdk/src/host/tooling.ts#L2428-L2445)).
- A search for `userAllowedMore`, `Allow 100 More` and `allowUnlimited` in `packages` finds nothing.
- A host tool can already ask a person and wait for the answer ([`code://packages/sdk/src/host/asking.ts#L1-L23`](../../packages/sdk/src/host/asking.ts#L1-L23)).
- Shell authentication already checks autopilot and auto-reply before it asks ([`code://packages/sdk/src/host/shellauth.ts#L243-L255`](../../packages/sdk/src/host/shellauth.ts#L243-L255)).
- Five session tools carry `deferLoading: true`: `set_workspace`, `isolate_session`, `rename_chat`, `archive_chat` and `move_session` ([`code://packages/sdk/src/tools/session.ts#L851`](../../packages/sdk/src/tools/session.ts#L851)).
- Seven of VS Code's ten lack it: `list_sessions`, `get_current_session`, `list_models`, `create_session`, `send_message`, `get_session_context` and `delete_session`.
- `list_agents`, ahpd's own, and `create_chat`, a legacy name in VS Code, lack it too.
- The Pass 8 boxes on per-session limits and on `deferLoading` are open ([`code://UPSTREAM.md#L40-L41`](../../UPSTREAM.md#L40-L41)).

## Who writes

- `packages/sdk/src/host/tooling.ts`: `beorn/main` changes 9 lines, none in `room` or the counts.
- `packages/sdk/src/host/tooling.ts`: `host/20261125-2148-a-default-agent-is-chosen` is active, `host/20261128-2009-a-plugin-is-held-to-its-grants` is built and waits for review, and `host/20261128-2009-a-record-names-its-mcp-servers` is planned.
- `packages/sdk/src/tools/session.ts`: `beorn/main` adds `resourceInputs` to `create_session`, and no branch changes `deferLoading`.
- `packages/sdk/src/host/asking.ts` and `packages/sdk/src/host/shellauth.ts`: no branch and no open plan changes them.

## The change

- A session tool at its limit asks in the calling chat, with VS Code's three options and words, through the host's own questions.
- Calls at one limit of one budget share one question, and each goes ahead only while its own turn runs.
- A call reserves room before it acts, and a call that finds only calls in progress waits for one to end.
- With autopilot, auto-reply or no running turn, the call is refused as today.
- A "Don't Allow" refusal says "Do not retry unless the user asks you to."
- An allowed call adds `userAllowedMore` to its result.
- The refusal counts the calls in progress.
- `list_sessions`, `get_current_session`, `list_models`, `create_session`, `send_message`, `get_session_context` and `delete_session` carry `deferLoading: true`.

## Questions for the plan

- The plan must ask Softov whether "Allow for This Session" lifts the budget of the session tree, or only the budget of the calling session.

## Open points

- Not checked: how ahpw draws a host question with three options, and how ahpc answers one.
