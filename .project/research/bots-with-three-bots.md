---
title: How bots live and talk, with three bots as the example
created: 2026-12-30
refs:
  - "[code://packages/bot/src/private.ts](../../packages/bot/src/private.ts) - `privateSessions`, the one private session of each bot"
  - "[code://packages/bot/src/talks.ts](../../packages/bot/src/talks.ts) - `botTalks`, one talk for each bot and person"
  - "[code://packages/bot/src/chat.ts#L1587](../../packages/bot/src/chat.ts#L1587) - the refusal of a second session with the same bot"
  - "[code://packages/bot/src/wake.ts#L569-L621](../../packages/bot/src/wake.ts#L569-L621) - `backOf`, the Back of a Front, started with `startChat` in the Front's session"
  - "[code://packages/bot/src/wake.ts#L605](../../packages/bot/src/wake.ts#L605) - the tools of a Back: `post_message`, `send_message` and the opt-in ones"
  - "[code://packages/bot/src/managers.ts#L102-L110](../../packages/bot/src/managers.ts#L102-L110) - `turnEnded`, the wake of a manager when its worker's turn ends"
  - "[code://packages/bot/src/plugin.ts#L1296-L1310](../../packages/bot/src/plugin.ts#L1296-L1310) - where the sender of a worker's turn is read"
  - "[code://packages/bot/src/mention.ts#L110-L128](../../packages/bot/src/mention.ts#L110-L128) - a mention wakes the private session, and a bot's post calls no bot"
  - "[code://packages/tasks/src/record.ts#L14-L118](../../packages/tasks/src/record.ts#L14-L118) - `TaskRecord`, its statuses and stamps"
  - "[code://packages/sdk/src/types/triggers.ts#L16-L24](../../packages/sdk/src/types/triggers.ts#L16-L24) - the eight session events an automation wakes on"
  - "[code://packages/sdk/src/tools/session.ts#L1686-L1700](../../packages/sdk/src/tools/session.ts#L1686-L1700) - `schedule_wakeup`, one kept wakeup per chat"
  - "[code://packages/sdk/src/host/tooling.ts#L2397-L2402](../../packages/sdk/src/host/tooling.ts#L2397-L2402) - `refusalOf`, the words Exo got"
---

# How bots live and talk, with three bots as the example

This is a proposal for Softov to read and decide.
It starts from the model Codex gave, with Softov's refinements of 2026-12-30.
A bot does all that an agent does.
It also has an identity, a private life, contacts, work and responsibilities.

Each point has a mark:

| Mark | Meaning |
|---|---|
| ✅ | Exists today. Checked in the code or the logs named. |
| 🟡 | Exists in part. The text says which part. |
| 🆕 | Does not exist. A proposal. |
| ❓ | Not checked yet. |

## 1. Words

| Word | Meaning |
|---|---|
| Agent | A capability that runs work: Claude, Codex, pi, Antigravity. |
| Session | A place where work runs and is kept. |
| Chat | One conversation inside a session. |
| Front | The chat of a talk that people and bots write in. ✅ |
| Back | The chat where a bot's agent does the work for a Front. ✅ |
| Bot | An identity that lasts and acts on its own. |
| Talk | A relationship that lasts between participants: one session. |
| Request | One thing a participant asked a bot to do. 🆕 |
| Commitment | A request a bot owes, kept until it ends. 🆕 |
| Task | A bounded unit of work on the task board. ✅ |
| Assignment | Responsibility for an activity or a session the bot did not start. 🆕 |
| Wake | An event that starts a turn of a bot. ✅ |
| Grant | Authority to do named actions. ✅ |

## 2. The three bots

| Bot | Agent | Real? | Role in the example |
|---|---|---|---|
| Ember | Claude, Opus | yes, `~/.bots/ember` | makes the marketing films with Softov |
| Exo | Antigravity, Gemini | yes, `~/.bots/exo` | outreach and posts for the AHP repositories |
| Atlas | any | **no, made up for the example** | reviews code; Ember is its manager |

Only Ember and Exo exist on this host today.
Atlas is here to show the manager case and a loop of three bots.

## 3. What a bot is made of

```mermaid
flowchart TD
    B(("Ember"))

    B --> I["Identity"]
    B --> P["Private life"]
    B --> C["Contacts"]
    B --> W["Work"]
    B --> R["Responsibilities"]

    I --> M["Memory and personality ✅<br/>record, folder, AGENTS.md"]
    I --> A["Agent runtime ✅<br/>replaceable"]

    P --> E["Events and wakes 🟡"]
    P --> G["Goals and planning 🆕"]

    C --> U["People ✅<br/>one talk each"]
    C --> O["Other bots 🆕<br/>one talk per pair"]
    C --> GR["Groups ✅"]

    W --> CH["Child sessions ✅"]
    W --> D["Requests it took 🆕"]

    R --> S["Supervised sessions 🆕"]
    R --> MB["Managed bots 🟡"]
    R --> AU["Automations ✅"]
    R --> CM["Commitments 🆕"]

    style B fill:#b45309,color:#fff
    style P fill:#581c87,color:#fff
    style C fill:#164e63,color:#fff
    style W fill:#166534,color:#fff
    style R fill:#854d0e,color:#fff
```

**Work** is what the bot started.
**Responsibilities** are what the bot answers for, started by it or not.
A session Softov hands over to Ember is Ember's responsibility, not Ember's work.

| Part | Mark | Fact |
|---|---|---|
| Record | ✅ | A Markdown file in the host's record store. Changing its agent starts a new Back, and the bot stays. (spec *The agent of a bot changes*) |
| Folder | ✅ | The bot's own files. Today the only memory that crosses chats. |
| Chat history | ✅ | Each chat has its own log. A new chat does not see the others. |
| Private session | ✅ | One per bot, made at its first wake. Exo's is `fbc20189`. |
| Talk with a person | ✅ | One per bot and person. A second one is refused. |
| Talk with a bot | 🆕 | Nothing like it exists. *One talk for each pair of bots* proposes it. |
| Child sessions | ✅ | A Back calls `create_session`. When the child stops, the Back that started it wakes. |
| A bot as a child | 🆕 | `create_session` for a `bot-chat` of a bot that the person already talks to is refused. |
| Managed bots | 🟡 | `manager` exists. See *Case B*. |
| Goals, commitments, supervision | 🆕 | See *Requests and commitments* and *Relationships*. |

## 4. One talk for each pair of bots

Softov chose one talk for each pair on 2026-12-30, and its shape on 2026-12-31: a shared Front, and each bot works at home.
The talk holds only what the two bots say to each other.
Each bot does its work in its own private session, in its own folder, machine and reach.

Why each bot works at home: a host session holds one bot.
It runs in one folder and one machine, and speaks for one participant in the `reaches` check. ✅ (`placeSession`, `seatShut`)
A Back of Exo inside a session of Ember would work in Ember's folder with Ember's reach.

```mermaid
flowchart TD
    subgraph ES["Ember's private session<br/>Ember's folder, machine, reach"]
        EB["Ember · with Exo<br/>Ember's Back for the talk"]
    end
    subgraph T["Talk Ember-Exo: a conversation of two bots"]
        F["the shared messages"]
    end
    subgraph XS["Exo's private session<br/>Exo's folder, machine, reach"]
        XB["Exo · with Ember<br/>Exo's Back for the talk"]
    end
    subgraph ST["Talk Softov-Ember"]
        SB["Ember's Back"]
    end

    SB -- "send_message bot:exo" --> F
    EB -- "a message of Ember's" --> F
    F -- "a message for Exo" --> XB
    XB -- "Exo's answer" --> F
    F -- "the answer, to the chat that asked" --> SB
    F -. "a message for Ember that answers no chat" .-> EB

    style F fill:#166534,color:#fff
    style EB fill:#92400e,color:#fff
    style SB fill:#92400e,color:#fff
    style XB fill:#1e40af,color:#fff
```

Two bots talking, from Softov's question to Ember's answer:

```mermaid
sequenceDiagram
    autonumber
    actor S as Softov
    participant SB as talk Softov-Ember: Ember's Back
    participant P as bot plugin
    participant F as talk Ember-Exo
    participant XB as Exo · with Ember, in Exo's private session

    S->>SB: "Ask Exo for 5 post ideas"
    SB->>P: send_message to bot:exo, "Can you prepare 5 post ideas?"
    P->>F: finds or makes the talk, posts it as Ember
    Note over P: keeps the chat that asked: SB
    Note over SB: Ember's turn ends. It does not wait.
    P->>XB: wakes Exo with the message and a link to the talk
    XB->>XB: works in Exo's folder, with Exo's tools
    XB->>P: the turn ends with its answer
    P->>F: posts the answer as Exo
    P->>SB: wakes the chat that asked with Exo's answer
    SB->>S: "Exo sent 5 posts"
```

How it works:

1. `send_message` to `bot:<slug>` finds the talk of the two bots, or makes it, and posts the message there as the sender. 🆕
2. The plugin keeps which chat sent it, so the answer goes back there. 🆕
3. The bot the message is for is woken in its Back for the talk: a chat of its private session, titled `<name> · with <other>`. 🆕
4. The answer is the text the Back's turn ends with, as in a talk with a person. The plugin posts it in the talk as that bot. 🆕
5. An answer wakes the chat that asked, where it is still there. Else it wakes the bot's own Back for the talk. 🆕
6. The talk stays for good. There is one per pair. 🆕

What exists and what is new:

| Part | Mark | Fact |
|---|---|---|
| A conversation with bots in it | ✅ | A group chat is a `conversation` session with bot participants. (`makeGroup`) |
| A bot woken in its private session | ✅ | A mention in a group wakes it there. (`mention.ts`) |
| A chat in the private session for one talk | ✅ | `<name> · with <other>`, started without a Front over it. (`pairs.ts`) |
| `send_message` to `bot:<slug>` | ✅ | A plugin takes a prefix with `registerSendTarget`. |
| The chat that asked, kept | ✅ | The message to the other bot carries it in `_meta['ahpd.botTalk']`, so no row keeps it. |
| A bot's message wakes another bot | ✅ | In a talk only, and under `talkHops`. In a group, a bot's post still wakes no bot. |
| The talk in the session lists | ✅ | It is a session of the owner, so it shows as one, for now. A place of its own comes later. |

Each bot's `allow` holds in its chat for a talk, since that chat is in the bot's own private session.
Softov chose both limits on 2026-12-31: an answer wakes only the chat that asked, and a message past `talkHops` hops from a person is refused.

Why not one session with a Back for each bot: a session holds one bot's folder, machine and reach, as said above.
Why not two talks that copy each other's messages: the two copies can drift, and there is no one conversation.

## 5. Requests and commitments

### A finished turn is not an answer

Exo's turn can end many times before Ember's request is done.

> **Ember:** Can you prepare the marketing campaign?
> **Exo:** Sure, I'll look into it. *(turn ends)*
> **Exo:** Which product are we launching? *(turn ends)*
> **Exo:** Here are the five posts. *(turn ends)*

Only the last one completes the request.
So a request has its own status, apart from the turns.

### The events of a request

These are words for the explanation. They are not new protocol actions.

```mermaid
stateDiagram-v2
    [*] --> asked: Ember asks
    asked --> accepted: Exo takes it
    asked --> declined: Exo says no
    accepted --> blocked: Exo needs input
    blocked --> accepted: input given
    accepted --> completed: result delivered
    asked --> cancelled: Ember withdraws
    accepted --> cancelled: Ember withdraws
    blocked --> cancelled: Ember withdraws
    completed --> [*]
    declined --> [*]
    cancelled --> [*]
```

| Event | Meaning | Wakes the asker? |
|---|---|---|
| turn ended | an execution cycle finished | no |
| message received | someone said something | only where the asker waits on it |
| request accepted | Exo took the responsibility | no, the asker reads it when it looks |
| request blocked | Exo needs input | yes |
| request completed | the result is delivered | yes |
| request declined | Exo will not do it | yes |
| request cancelled | the asker withdrew it | wakes Exo |

### What exists to keep a commitment

Checked on 2026-12-30:

| Mechanism | Mark | What it gives | What is missing |
|---|---|---|---|
| Tasks | 🟡 | A record that lasts. `status` is `todo`, `doing`, `blocked`, `review`, `done` or `dropped`. It has `bot`, `session`, `blockedBy` and stamps. | No field for who asked or who owes it. `session` is only where it was made. A change of status wakes nobody. |
| Automations | 🟡 | Wakes on eight session events, such as `turnCompleted`, `idle` and `childFinished`. At most 20 an hour. | Only session events. No event of a request or of a task. |
| `schedule_wakeup` | 🟡 | One wakeup per chat, kept through sleep and restarts, up to 30 days. | One per chat, and only by time. It can do "follow up tomorrow". |
| `child_finished`, `wake-worker.md` | 🟡 | A wake when a child or a worker goes quiet. | It fires on the end of a turn, which is the wrong signal. |

### Proposal: a request is a task

🆕 A request is a task with two new fields:

| Field | Meaning |
|---|---|
| `requester` | who asked, a person or a bot, and the chat that asked |
| `assignee` | the bot that owes it |

The task's status is the request's status:

| Request | Task status |
|---|---|
| asked | `todo` |
| accepted | `doing` |
| blocked | `blocked` |
| delivered, the requester checks it | `review` |
| completed | `done`, set by the requester |
| declined, cancelled | `dropped` |

🆕 A change of status wakes the requester's chat, as *Where a wake goes* says.
A turn that ends with no change of status wakes nobody.
The commitments of a bot are the open tasks where it is the `assignee` or the `requester`.
They survive turns, sleep, a change of agent and a restart, because a task is a record.
Softov sees them on the task board.

The shape of one, for the explanation:

```json
{
  "id": "t123",
  "title": "Prepare five marketing posts",
  "status": "doing",
  "requester": { "who": "bot:ember", "chat": "talk Softov-Ember, Ember's Back" },
  "assignee": "bot:exo",
  "talk": "talk Ember-Exo",
  "chain": { "root": "t120", "depth": 2, "startedBy": "user:root" }
}
```

## 6. Where a wake goes

```mermaid
flowchart LR
    EV["An event for Ember"] --> Q{"What is it?"}
    Q -- "a message from Softov" --> T1["talk Softov-Ember"]
    Q -- "a request of Ember's changed status" --> T2["the chat that asked,<br/>while it is open"]
    T2 -. "else" .-> PS["Ember's private session"]
    Q -- "a supervised session needs approval" --> T3["the place Ember supervises from"]
    Q -- "a schedule or an automation" --> PS
    PS -. "now and then" .-> SUM["one summary of open commitments"]
```

- 🆕 The chat that asked gets the answer, where it is still there. Else the private session gets it.
- 🆕 The private session is not woken for every message. That costs tokens and fills its context.
- 🆕 It gets a summary where something needs a choice: "Exo sent the drafts. Atlas still reviews the release. Softov wants an update before 17:00."
- ✅ Schedules and automations wake the private session today.

## 7. Relationships

Each relationship is its own grant. One does not give another.

| Relationship | Meaning | Mark |
|---|---|---|
| Owner | administers the bot | ✅ `owner` on the record |
| Contact | may talk with the bot | 🟡 people ✅, bots 🆕 |
| Manager | has authority over another bot | 🟡 `manager` on the record |
| Supervisor | answers for a session or an activity | 🆕 also the "take the wheel" feature |
| Delegate | may act for someone within a scope | 🟡 a bot acts for its owner ✅, a narrower scope 🆕 |

Ember can be a contact of Exo, the manager of Atlas, the supervisor of a Claude session, and act for Softov, all at once.

## 8. The cases

### Case A: Ember asks Exo, its peer

Today ✅, from the logs of 2026-12-30:

```mermaid
sequenceDiagram
    autonumber
    actor S as Softov
    participant ET as talk Softov-Ember
    participant XP as Exo private session
    participant H as Host

    S->>ET: "Can you talk to another bot?"
    ET->>XP: send_message
    XP->>H: send_message back to Ember
    H--xXP: refused, outside-reaches
    Note over ET: Ember waits. Nothing comes.
```

Proposed 🆕:

```mermaid
sequenceDiagram
    autonumber
    actor S as Softov
    participant ET as talk Softov-Ember
    participant F as talk Ember-Exo: Front
    participant XB as talk Ember-Exo: Exo's Back
    participant TK as task t123

    S->>ET: "Ask Exo for 5 post ideas"
    ET->>TK: request, assignee exo, requester this chat
    ET->>F: "Can you prepare 5 post ideas?"
    Note over ET: Ember's turn ends. It does not wait.
    F->>XB: the message names Exo
    XB->>TK: status doing
    XB->>F: "Which film?"
    XB->>TK: status blocked
    TK-->>ET: wake: blocked, "Which film?"
    ET->>F: "night-shift"
    XB->>TK: status doing
    XB->>F: "Here are the 5 posts"
    XB->>TK: status review
    TK-->>ET: wake: delivered
    ET->>TK: status done
    ET->>S: "Exo sent 5 posts"
```

### Case B: Ember is Atlas's manager

Today 🟡, from the code, not tried on this host:

- Ember sends into Atlas's private session with `send_message`. A manager reaches every bot below it.
- When Atlas's turn ends, the plugin reads who sent the message. If it was Ember, Ember's private session gets `wake-worker.md`.
- `wake-worker.md` names the session and the status, not the answer.
- The wake goes to Ember's private session, not to the talk where Softov asked.

Proposed 🆕: a manager uses the same talk and requests as a peer.
Being the manager only adds what Ember may change in Atlas, such as its record.

### Case C: a chain, Ember asks Exo, Exo asks Atlas

Two things look alike and are not:

| | What happens | Fine? |
|---|---|---|
| A circular conversation | Ember asks Exo. Exo asks Atlas. Atlas asks Ember which PR. Ember answers. Atlas, then Exo, finish. | yes |
| A circular dependency | Ember waits on Exo, Exo on Atlas, Atlas on Ember, and none can go on. | no |

```mermaid
flowchart LR
    E["Ember"] -- "t1 blockedBy t2" --> X["Exo"]
    X -- "t2 blockedBy t3" --> A["Atlas"]
    A -- "t3 blockedBy t1" --> E
    style E fill:#92400e,color:#fff
    style X fill:#1e40af,color:#fff
    style A fill:#166534,color:#fff
```

- A bot takes new questions while it waits, because it does not hold a turn open for a request.
- 🆕 A blocking cycle shows as a loop in the tasks' `blockedBy`. The host finds it and tells the person who started the chain.
- 🆕 Each request carries its chain: the first request, its depth and the person who started it.
- 🆕 Limits stop a runaway chain. See *Limits*.
- ✅ Today the only guard is in groups: a bot's post calls no bot.

### Case D: two people, one bot in the middle

Softov owns all three bots. Suppose Alice may talk to Exo.

- Alice asks Exo something, and Exo asks Ember.
- Ember knows Softov's films and plans. Its answer goes to Exo, and Exo answers Alice.

Today every bot of one owner acts for that owner ✅, and a bot reaches only bots of the same owner ✅.
🆕 A request keeps the scope of the person who started the chain, from the first bot to the last.
Ember answers with what Alice may see, not with what Softov may see.
The folder is a gap: Ember's agent can read all its notes in any chat. See *Later: memory scopes*.

### Case E: the three bots in one group with Softov

- Softov writes "@Ember and @Exo, plan the launch".
- Ember answers. Its post does not call Exo, because a bot's post calls no bot ✅.

🆕 A bot may call a bot in a group when it names it, and the group's policy allows it, under the limits.

### Case F: Exo changes its agent

- Softov moves Exo from Antigravity to Claude. A new Back starts, and Exo stays Exo ✅.
- The talks with Ember and Atlas stay, because they are sessions of the pair, not of the agent.
- The commitments stay, because they are tasks.
- How much of a talk's log a new Back reads ❓.

## 9. Limits

🆕 Limits on a chain, set on the host and on a bot. The values are examples.

```yaml
communication:
  maxDepth: 8
  maxAutonomousTurns: 24
  maxConcurrentRequests: 10
  maxChainDuration: 30m
  maxChainCostUsd: 2
```

A chain that hits a limit stops, and the person who started it is told.

## 10. Use what the host has

Do not make a bot copy of each host tool.

| Host part | Use for bots | Mark |
|---|---|---|
| `create_session` | start work | ✅ |
| `send_message` | talk to a session, or to a contact such as `bot:exo` resolved to the pair's talk | ✅ sessions, 🆕 contacts, ❓ how much it must change |
| `get_session_context` | read history a bot may read | ✅, with the gap in *Fixes* |
| Back | the place a bot works for one Front | ✅ |
| seat | who acts | ✅ |
| `reaches` | which relationships a bot may use | ✅ |
| grants | authority given to a bot | ✅ |
| wakes | start a bot again after an event | ✅ |
| tasks | requests and commitments | 🟡 needs `requester`, `assignee` and a wake on status |

A `message_bot` tool comes only if `send_message` cannot carry a contact cleanly.

## 11. Decisions

Softov's answers, 2026-12-30:

| # | Question | Answer |
|---|---|---|
| 1 | One shared chat, or a side for each bot? | One logical conversation, a separate place for each bot: one talk for the pair, and each bot works in its own private session (2026-12-31). |
| 2 | Who sees a talk between bots? | Their owner and the participants given access. |
| 3 | Bots of different owners? | Built for it now. Off by default. |
| 4 | Whose view in a chain? | The scope of the person who started it, kept to the end. |
| 5 | Where does an answer wake? | The chat that asked, where it applies, else the private session. |
| 6 | Bots call bots in groups? | Yes, by naming the bot, under the group's policy. |
| 7 | What stops a chain? | Depth, turns with no person, time and cost, together. |

Softov's answers, 2026-12-31:

| # | Question | Answer |
|---|---|---|
| 8 | Does a request always become a task? | No. A question answered at once stays a message. A request that cannot end in the same turn becomes a task. |
| 9 | Who sees the tasks between two bots on the board? | The owner, and the participants of the talk between the two bots. |
| 10 | Does `review` count as completed? | No. `review` wakes the requester, which reads the result and sets `done` or sends it back. The request completes at `done`. |
| 11 | Does a bot ask before `schedule_wakeup`? | Not where a person allowed it for that bot. The permission is the bot's own: one given to Ember does not hold for Exo. |

Answer 11 is made: a bot's `allow` lists the approval rules its talks and its private session take, and only its owner sets it - [bots.md](../specs/bots.md).

## 12. Order of work

```mermaid
flowchart LR
    P1["1. Fixes"] --> P2["2. Talks between bots"]
    P2 --> P3["3. Replies and requests"]
    P3 --> P4["4. Managers as contacts"]
    P4 --> P5["5. Supervision, handover"]
    P5 --> P6["6. Commitments, coordination"]
    P6 --> P7["7. Memory scopes, other owners"]
    P7 --> P8["8. Bots together in groups"]
```

| Phase | What |
|---|---|
| 1 | Find why `get_session_context` reads Exo's chats as empty. Find why a Front turn stayed open for 20 hours. |
| 2 | One talk for each pair of bots, and each bot's Back for it in its private session. Resolve `bot:<slug>` to that talk. The answer wakes the chat that asked. |
| 3 | Requests as tasks with `requester` and `assignee`. A change of status wakes the chat that asked. |
| 4 | A manager talks to its worker through the same talk and requests. |
| 5 | A bot supervises a session it did not start, and a person hands one over. |
| 6 | The private session gets summaries of open commitments and plans its day. |
| 7 | Memory scopes. Then talks between bots of different owners. |
| 8 | Bots call bots in groups, under the limits. |

## 13. Fixes apart from the model

Made on the branch `fix/bot-private-session-and-front-turns` on 2026-12-30.

| Fix | Mark |
|---|---|
| `get_session_context` read a sleeping session as empty. It reads the kept transcript now, starts no agent, and says `asleep`. | ✅ fixed |
| A Front turn of Ember stayed open about 20 hours, from 2026-12-29 09:12 UTC. A Front turn now waits no more on a message that left its Back with no turn taking it up. | ✅ fixed the gap. The exact 2026-12-29 sequence ❓: a Back turn started at 09:10:38 never reached Claude. |
| Ember's message to Exo is still in Exo's private session. Softov chose to leave it. | ✅ |
| The private session's main chat had only the bot's name. It is titled `<name> · private` now, and an old one is renamed at its next wake. | ✅ fixed |

## 14. Later: memory scopes

Softov chose on 2026-12-30 to refine memory later.
The problem to solve then: an agent reads every file in the bot's folder, in any chat.
A request from Alice should not put Softov's private notes in the model's context.
Scopes to weigh then: public, bot, owner, contact, project, conversation and task.
The limit has to hold on what a chat can read, not only on what the model is told.
