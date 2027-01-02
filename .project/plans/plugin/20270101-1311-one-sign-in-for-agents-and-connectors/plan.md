---
title: One sign-in for agents and connectors
domain: plugin
status: active
priority: high
created: 2027-01-01
revalidated: 2027-01-01
requires:
  - plans/acp/20261207-1713-an-agent-signs-in-with-a-link/plan.md
  - plans/plugin/20261102-1054-a-connector-signs-in-with-a-device-code/plan.md
changes:
  - specs/agent-backends.md
refs:
  - git://211c7c331 - the commit of ahpd the facts were checked at
  - "[code://packages/sdk/src/types/connectors.ts#L340-L447](../../../../packages/sdk/src/types/connectors.ts#L340-L447) - `CodeSignIn`, `DeviceSignInStart`, `DeviceSignInPoll` and `DeviceSignIn`, the flows a connector declares"
  - "[code://packages/sdk/src/connectors/channel.ts#L40-L70](../../../../packages/sdk/src/connectors/channel.ts#L40-L70) - `signin` and `signin-finish`: the state the host keeps for the caller, the polling, the settled outcome"
  - "[code://packages/sdk/src/agents/channel.ts#L1883-L2010](../../../../packages/sdk/src/agents/channel.ts#L1883-L2010) - `loginOne`: a program in a host terminal, its lines as frames, the link read from the output"
  - "[code://packages/sdk/src/agents/channel.ts#L2018-L2062](../../../../packages/sdk/src/agents/channel.ts#L2018-L2062) - `loginCodeOne`: the code typed into that terminal, owner only"
  - "[code://packages/agent-acp/src/devicelogin.ts](../../../../packages/agent-acp/src/devicelogin.ts) - an ACP client run as a terminal program so the terminal flow can print Codex's device code"
  - "[code://packages/agent-acp/src/adapter.ts#L118-L183](../../../../packages/agent-acp/src/adapter.ts#L118-L183) - the `acp-login` adapter, a connector with a check and no sign-in"
  - "[code://packages/agent-claude/src/adapter.ts#L205-L260](../../../../packages/agent-claude/src/adapter.ts#L205-L260) - a connector's `signIn` as a pasted code, the shape an agent's code flow would take"
  - "[code://.project/briefs/codex-takes-several-logins.md](../../../briefs/codex-takes-several-logins.md) - Codex logins as `acp-login` connectors, which signs them in the way this plan gives them"
  - file:///github/ahpw/src/resources/connectors/SignInStep.tsx - ahpw's one sign-in step for connectors: a device code with copy buttons, or a pasted code
  - file:///github/ahpw/src/resources/agents/SignIn.tsx - ahpw's separate box for an agent's sign-in, which this plan removes
---

## Goal

An agent and a connector sign in through one contract.
Both declare the same flows, a pasted code or a device code.
Both answer the same fields: a page, a code and a state the host keeps for the caller who started the sign-in.
A client asks again with the same state after a reload and gets the same answer.
A client draws both with one component, and a plugin that adds a sign-in writes it once.
Today an agent signs in through a host terminal whose lines the host reads, and a connector signs in through `start`, `poll` and `exchange`.
Those are two ways to do one thing, and the agent way cannot show a code or survive a reload without a side channel.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `211c7c331`.

### Searches performed

- `rg "signIn" packages/sdk/src/types/connectors.ts` - a connector adapter declares `CodeSignIn`, `DeviceSignIn` or `RedirectSignIn`.
- `rg "signin-finish" packages docs .project` - the connector commands, the briefs and the plans that use them.
- `rg "loginer|loginOne|loginCode" packages/sdk/src packages/agent-acp/src` - the agent's terminal sign-in and its one user, `agent-acp`.
- `rg "userCode|x-ahpd.link" /github/ahpw/src` - ahpw keeps an agent's link in memory only, from progress frames.

### Runtime path

```
connector: signin -> adapter.start -> { state, url, code, expires } -> host polls adapter.poll -> values -> put -> vault
agent:     login  -> terminal -> program prints -> host reads link from lines -> frames -> loginCode typed back
```

### Gaps

- A connector's `DeviceSignIn` ends by writing `values` into a record. An agent's sign-in writes nothing: the program keeps its own credentials, so the contract needs a second way to end.
- The connector state is in memory and is never read back. A reload of the connector dialog loses its code as well.
- An agent that signs in by a terminal program (Antigravity) has no `start` or `exchange`. The contract has to wrap it as a flow, not bend the channel to it.
- `acp-login` connectors have no sign-in, so a Codex login on a connector is signed in by hand.
- `Not found: a shared sign-in session type - searched "signIn" and "SignInSession" in packages/sdk/src.`

## Answers

| What | Source | Task |
| --- | --- | --- |
| Agents and connectors use one sign-in mechanism, in the same channel shape, so a sign-in is written once and reused. | "they are suppose to be in ahp channels like the same mechanism... so users can implemented more easy and we could reuse things" (Softov, 2027-01-01) | 01 |
| The plan is written first, and the questions are asked while it is built. | "write the plan and ask questions while implementing it" (Softov, 2027-01-01) | 01 |
| Nothing merges before Softov validates it. The code already merged may be replaced. | "I will validate before any merge... the new code will replace some of it" (Softov, 2027-01-01) | 05 |
| A start that a caller repeats while its sign-in waits answers the same state. | (defaulted: a reload must not start a second sign-in) | 01 |
| Only the caller who started a sign-in reads its state, with the owner rule the host's terminals use. | (defaulted: whoever enters a device code signs their own account in to the host) | 01 |
| The session is built beside the connectors, and they move onto it last, after Softov has validated the agents' sign-in. | "after what I asked is implemented then I see it working I can choose to delete work or follow another path" (Softov, 2027-01-01) | 01, 06 |
| Codex and Antigravity sign in as the daemon user for now. The connector sign-in follows later with the same flow. | "lets go 1 for now" (Softov, 2027-01-01) | 03 |
| The terminal stays an implementation detail of an agent that needs one. The channel does not name it. | (defaulted: a later method must replace it without a channel change) | 03 |
| ahpw draws an agent's sign-in with the connectors' step. | (defaulted: one component is the point of this plan) | 04 |

## Proposed architecture

- **Data flow** - A flow declares `start` and then `poll` or `exchange`, as a connector's flow does. The host answers `{ state, url, code?, expires }` and keeps the rest.
- **Event flow** - The host polls a device flow until it settles. A settled sign-in calls the channel's `settle`: a connector writes its `values`, an agent marks its sign-in ready and probes it again.
- **State flow** - A session is held by state, in memory, for the caller, until it expires. A repeated `start` by the caller answers it again.
- **Layer responsibilities** - sdk: the session, the commands and the operations.
  agent-acp: Codex's device flow over ACP `authenticate`, and Antigravity's terminal program as a code flow.
  ahpw: one sign-in step.
- **Source-of-truth files** - [`code://packages/sdk/src/types/connectors.ts`](../../../../packages/sdk/src/types/connectors.ts) for the flows, and the shared session in `packages/sdk/src/signin/` once task 01 creates it.

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a shared sign-in session](task-01-a-shared-sign-in-session.md) | done | - |
| [02 - an agent declares its sign-in](task-02-an-agent-declares-its-sign-in.md) | done | 01 |
| [03 - acp agents use the flows](task-03-acp-agents-use-the-flows.md) | done | 02 |
| [04 - ahpw draws one sign-in step](task-04-ahpw-draws-one-sign-in-step.md) | done | 02 |
| [05 - the second mechanism goes](task-05-the-second-mechanism-goes.md) | done | 03, 04 |
| [06 - connectors move onto the session](task-06-connectors-move-onto-the-session.md) | todo | 05 |

## Risks and tradeoffs

- A shared session could disturb the connectors channel, which works today.
  Task 01 leaves it alone, and task 06 moves it only after validation, with its tests as the guard.
- The session and the connectors' table are two copies of one logic until task 06 lands.
- An agent's flow ends without values - the session takes a `settle` each channel gives, not a connector's `values`.
- The daemon user's sign-in is shared by every record of a program.
  A connector's sign-in is for one record.
  The plan keeps both, and *Resume state* asks which one Codex uses.
- Pull requests ahpd #863 and ahpw #261 added a side channel for the code - they were closed, unmerged.

## Resume state

- **Done so far:** task 01, 2027-01-01: `packages/sdk/src/signin/session.ts` with three flows (`poll`, `wait`, `code`) and 18 tests.
  Fix after Softov's first try, 2027-01-01: a Codex row had no sign-in state, so Sign in never hid.
  The initialize read now asks `auth/status` and the row's `signIn` hook answers for a row with a login method.
  Task 04, 2027-01-01: ahpw branch `feat/agent-sign-in-step`, in `/github/ahpw.worktrees/shared-sign-in`.
  It draws the flow with a `StartedFlow` that the connectors' step shares.
  After a reload it asks for its own sign-in with `signin` and `resume`.
  Task 03, 2027-01-01: Antigravity's program is a `code` flow (`programSigner`), checked live against agy without a sign-in.
  Task 03, Codex half, 2027-01-01: `packages/agent-acp/src/signin.ts` signs in by ACP `authenticate` with no terminal, checked live against codex-acp 2.18.0 without finishing a sign-in.
  Task 02, 2027-01-01: `Agent.signer`, the `signin` operation and `signin` and `signin-finish` commands on the agents channel.
  Softov validated tasks 01 to 04 by hand and merged ahpd #864 and ahpw #262, 2027-01-01.
  Task 05, 2027-01-01: the terminal `login`, `loginCode` and `devicelogin.ts` are removed in ahpd #865, and the page's terminal sign-in in ahpw #263.
  The session refuses another caller's finish as the connectors do, ahpd #866.
  Connectors gain `connector/logout`, 2027-01-01.
  It forgets the key and refresh token the adapter's sign-in fills, and asks a confirmation.
  It keeps every other setting and the account, and is offered only where the adapter signs in.
- **Next action:** [task 06](task-06-connectors-move-onto-the-session.md), the connectors move onto the session, in its own pull request.
- **Open questions:**
  1. Should `x-ahpd/agents/login` keep its name as an alias for a while? - answered: no, it is removed.
  2. Where does the shared session live, `packages/sdk/src/signin/` or beside the connectors? - proposed: its own folder, since agents use it too.
  3. Should a session survive a daemon restart? - proposed: no, a restart ends the sign-in and the person starts again.
- **Watch out for:** ahpw is another repository, and its pull request needs the host's one. A device code is sensitive while it waits, so no log, frame or row may carry it to anyone but the caller.

## Final verification checklist

- [ ] A connector's device and code flows behave as before.
- [ ] Codex signs in from ahpw with a code in the box and survives an F5.
- [ ] Antigravity signs in with a pasted code through the same step.
- [ ] A second person cannot read another's state.
- [ ] No terminal is needed for Codex.
