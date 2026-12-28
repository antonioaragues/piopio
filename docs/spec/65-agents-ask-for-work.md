# 65 · Agents that ask for work: an agent takes requests from its channels to Piopio in your projects

Status: **proposed 2026-12-28, nothing decided, nothing built.** It comes from the user's question of whether a Piopio
agent can start work in a project from Slack, and from their answer to "no, not directly": give an agent one or more
projects, and let it talk to Piopio there. The agent is the way in, through its channels; Piopio does the work.

It builds on 26 (CL2, CL3 and CL8: agents are contacts, Piopio works in projects, `ask_agent` is the bridge), 41 (the
outside way in: grants, `start` / `send` / `stop`, conversations marked "from <client>"), 63 (channels, and CN15: in a
channel nobody is the owner), 24 (a report that wakes the conversation it belongs to) and 64 (a message isn't your
word).

**The idea in one line:** you give Rita a project; someone writes to her on Slack; she opens a conversation with Piopio
in that project, passes it the request, and brings its answer back to the thread.

## 1. Why

What the user wants: to be reached where they and their team already talk, and to have the work done where it's done
well. Today these are apart:

- **An agent has the channels** (Telegram, Slack; 63) but no project. It has no shell and no project tools
  (`runtimes/agent.ts`), and CL2 says it never joins a project.
- **Piopio has the projects** but no channels. Piopio has none, as it isn't a contact (27 AU7).
- **The way across today is GitHub and a factory:** the agent opens an issue with a label, a factory in the project
  takes it and opens a draft PR (56). It works, but nobody waits for an answer in the thread, the brief and the PR are
  approved in Piopio, and it only works from your own DM.
- **63 §9 leaves it open:** "a team will want the agent to know something about the work… the next step is a list of
  folders or apps an agent may use with the team, decided by you."

The way this spec takes keeps CL3 whole: **in a project, Piopio does the work.** What changes is who can ask for it.
CL8 lets a project's conversation ask an agent; this lets an agent ask a project.

## 2. What Piopio has today

Checked in the code on 2026-12-28.

| Piece | Today | What's missing |
|---|---|---|
| Someone outside starting work in a project | 41's way in, built to MS1: a grant (`OutsideScope`: access, projects, budget, agents), `start`, `send`, `wait`, `stop` (`outside/work.ts`). Supervised caps at Ask and continues only its own conversations; at most 5 working at once; a monthly budget | A grant held by an agent, not an MCP client |
| Marking where a conversation came from | `startedBy: { client, grantId, access }`, the sidebar's "from <client>" line and the "Started by" bar (41 PM7) | The person and the place behind the agent |
| A conversation's report waking another | A side conversation's report wakes its parent (`reportToParent`, `sessions/children.ts`), at most `WAKE_LIMIT` (5) times in a row without you | Waking an agent's conversation, not a Build one |
| An agent answering later | An answer owed is kept by operation (63 CN9), for the turn the message started. `send_message` goes to a person or the owner | Answering in the thread a request came from, after another turn |
| Who can make an agent do what | AS2 (`refusalFor`): the owner everything, a contact an allowlist (`CONTACT_TOOLS`), a channel a contact's rights (CN15) | A rule for project tools |
| Approvals from a channel | The owner's DM, with the whole content, if Approve from here is on (CN10) | Approvals of a Build conversation the agent started |

## 3. Decisions

All proposed.

**What the agent gets**

| ID | Decision | Instead of |
|---|---|---|
| **PA1** | **You give an agent projects.** In its Details › **Projects**, none by default. Each with a level: **Questions** (Piopio answers in Read only) or **Changes** (Piopio changes files in a worktree of its own, in Auto-edit). Never Full auto. | The agent working in the folder (CL8 holds), or every project at once |
| **PA2** | **It's 41's grant, held by an agent.** A grant with the agent as its client, the same checks and the same work tools: start, send, stop, and reading its own conversations. Questions is Read only; Changes is Supervised, capped at Auto-edit instead of Ask, and always in a worktree. | A second way in, with rules of its own |
| **PA3** | **Piopio does the work.** What the agent starts is an ordinary Build conversation in the project, with Piopio, its prompt and its tools. It's in the sidebar, marked "from Rita · Slack · Marta", and you can take it over (PM7). The agent gets no shell, no files and no project tools. | Giving agents Build's tools (CL2) |
| **PA4** | **The agent and the project on the same machine.** Both on this Mac, or both on your server. An agent on Cloudflare doesn't see its projects, and Details says so. | Reaching your Mac from the cloud, in this version |

**Who can ask**

| ID | Decision | Instead of |
|---|---|---|
| **PA5** | **Who asks decides, not the agent.** You, in your DM or in the agent's chat in Piopio: what the project's level allows. Anyone else, a channel included: nothing, unless that project lets them. Per project, **Others can ask**: off, or on for the contacts and channels you pick, each with its own level, never above the project's. | Everyone who can talk to the agent can reach your code |
| **PA6** | **The permission is the trust, so there's no second gate.** Someone you let ask for changes gets them as you would: Auto-edit in a worktree, with no plan to approve first. What leaves the sandbox (pushing, merging, a command outside it) asks you (PA8), as it does for you. **A channel starts at Questions:** letting it ask for changes trusts everyone who reads it, guests included, so Changes for a channel is chosen on purpose. *Until 2026-12-28 this said that a change someone else asks for starts in Plan mode and waits for your yes on the plan. The user: if we've already given those people permission, why go through a plan?* | A plan to approve for every request from someone you already trust; or Ask, which stops at the first change while you're away |
| **PA7** | **The request is passed on as it was written.** The tool takes the agent's brief. The engine puts the person's message before it, word for word, with who wrote it and where, as `answer_in_private` does (63 §9.1). The agent can't write "the owner asked". | The agent's summary as the only record of what was asked |

**While it works**

| ID | Decision | Instead of |
|---|---|---|
| **PA8** | **Approvals never go through the agent.** Piopio's permission requests in that conversation go to you, in Piopio and in your DM under CN10, as they would without the agent. The agent can't answer them, and whoever asked isn't asked. | Passing on approvals (64 BC5) |
| **PA9** | **Questions about the work go back the way they came.** When Piopio asks something there ("the top button or the bottom one?"), the agent gets it and asks in the thread. The person's answer goes back with send, quoted as in PA7. | Sending every question to you |
| **PA10** | **The answer comes back by waking, not by waiting.** The conversation's report (done, needs an answer, waiting for your approval, failed or stopped) wakes the agent's conversation it came from, once per state, at most 5 times in a row without a person's message (`WAKE_LIMIT`). | `wait`, a turn that polls (64 BC7) |
| **PA11** | **The answer goes where the request came from.** The thread, or the DM. It's an answer owed, kept on disk like CN9's, and it survives a restart. | `send_message` to your preferred channel |
| **PA12** | **One thread, one conversation.** What's written later in that thread goes to the same conversation, queued, never steering (BC4). In a DM, which has no threads, the agent goes on in the last one it started in that project, and asks when there could be more than one (BC3). | A new conversation per message |
| **PA15** | **In a channel's thread, only what mentions the agent reaches it.** It reads only mentions in a channel (63 §9), so a follow-up there says @Rita. The rest of the thread is people talking, and goes nowhere. In a DM everything reaches it. | Reading the whole channel, which 63 §9 decided against |

**Limits**

| ID | Decision | Instead of |
|---|---|---|
| **PA13** | **It's paid from the agent's budget.** What these conversations spend counts in its monthly cap (AS3) and in the grant's. At 100% it can't start or send, and tells the person so. At most 5 of its conversations work at once (`MAX_WORKING`). | The project's own spending, which a busy channel could eat |
| **PA14** | **What it sends to a channel, others read.** In a channel, the agent says before the first answer that its answer will be read there, and Piopio's prompt is told who reads it. With Questions, a channel gets answers about the code, not files. | Sending a channel whatever Piopio wrote for you |

## 4. What you see

The screens would show Rita, with the project *Shop*, in a Slack workspace with a #shop channel. They're to be designed
before anything is built.

### 4.0 Three places, one request

A request lives in three places, each with its own part:

| Where | Who's in it | What's in it |
|---|---|---|
| **The Slack thread** | The people, and Rita | The request; Rita's "I've asked Piopio"; what Piopio asks, through her; the answer at the end. What people say to each other there too, which Rita doesn't get unless it mentions her (PA15) |
| **Rita's conversation** | Rita, with that person (a DM) or that channel (63 CN8, §9) | Every request she passes on and every report that wakes her. There's one per channel, so several threads share it: each request carries the thread it came from (§5.3) |
| **Piopio's conversation in the project** | Piopio, and you if you take over | The work: the request and what was added later, quoted with who wrote it; reading, changes, commands, the diff, the branch |

- **The thread isn't a mirror of Piopio's conversation.** The work, its steps and its diffs stay in Piopio. The thread
  gets what someone waiting needs: that it started, what Piopio asks, what it's waiting for, and the result with its
  branch or PR. Rita writes it for the thread, from Piopio's answer, without leaving out what went wrong.
- **Piopio's conversation isn't a mirror of the thread either.** It gets the request and what's written to Rita later in
  that thread, quoted (PA7), not the rest.
- **They link to each other.** Rita's last answer in the thread has a link that opens the conversation in Piopio, which
  only you can open. In Piopio, the "Started by" bar links back to the thread.

### 4.1 Giving it a project

- **Details › Projects,** under Can use: "Projects Rita can ask Piopio for work in". **Add project** lists yours.
- **Each row:** the name, the level (**Questions** / **Changes**) and **Others can ask** (off / the contacts and channels
  it's on for, each with its level; a channel added starts at Questions). A line under it says what this means: "You
  and Marta can ask for changes. #shop can ask questions".
- **On Cloudflare,** the section says "Rita can reach these projects only while she runs on this Mac".

### 4.2 Asking, from Slack

> @Rita the export button in the shop doesn't do anything, can you look?

- **Rita answers in the thread at once:** "I've asked Piopio in Shop. I'll answer here." If whoever asked may only ask
  questions and asked for a change, she says so, and offers to ask Piopio what's wrong instead.
- **A follow-up in the thread** says @Rita, or it doesn't reach her (PA15).
- **When it's done,** in the same thread: what Piopio found or did, in its words, and the branch or PR if there's one.
- **When Piopio asks something,** Rita asks it in the thread, with the options numbered (CN11).
- **When it waits for you,** the thread says "Waiting for Toño's approval". Nothing more until it moves.

### 4.3 In Piopio

- **The conversation** is in Shop's list, with "from Rita · Slack · Marta" under its title. Its first message shows the
  request quoted, with who and where, then Rita's brief.
- **The "Started by" bar** says "Rita started this for Marta in #shop" and offers **Take over**. From your first message
  it's yours: it no longer reports to Rita, and the thread is told "Toño has taken this over".
- **In Rita's chat** a grey line: "Asked Piopio in Shop · Export button ›", which opens the conversation.

### 4.4 Approvals

A permission Piopio asks for (pushing, merging, a command outside the sandbox) is the conversation's usual card, with one line on top: "Marta asked for
this in #shop, through Rita". In your DM they come under CN10, with buttons only if the whole content fits.

## 5. Engine

### 5.1 The grant

An agent's projects are grants of 41 (`OutsideGrant`), with `client` the agent's id. They're kept with the agent's
definition, so they move with it, and listed in Settings › Permissions › Outside agents under "Your agents". They don't
expire after 30 days unused, as an MCP client's do: they last as long as the agent has the project.

`OutsideScope` grows one field: `others`, the contacts and channels (`place:slack_<id>`) that may ask, empty by
default.

### 5.2 Tools

In the agent's conversations, only when it has a project:

| Tool | What it does |
|---|---|
| `project_ask` | Start a conversation with Piopio in one of its projects: `project`, `title`, `brief`. Checks PA5, quotes the person's message (PA7), starts in Read only (Questions) or in Auto-edit in a worktree (Changes), at the level of whoever asked. Returns the conversation's id. |
| `project_send` | Add to one it started: the person's words quoted, and the agent's. Queued, never steering. |
| `project_stop` | Stop one it started. |
| `project_list` | The ones it started, with their state, the latest first. |

They're 41's `start`, `send`, `stop` and its reading tools, called in the engine, not over MCP. `wait` isn't offered:
the report wakes the agent (§5.3).

In AS2 they're tools of their own: the owner may use them as the project allows, a contact or a channel only for a
project whose `others` names them, and another agent never (`PEER_REFUSED`).

### 5.3 The report

A conversation an agent started carries `startedBy: { kind: "agent", agentId, grantId, person, place, address }`.
`address` is where the request came from, so the answer can go there (PA11).

When its state changes (done, needs an answer, waiting for approval, failed, stopped), the engine adds a note to the
agent's conversation for that person or place, with a prefix that marks it as not a person's words (`NOTE_PREFIX`),
and wakes it. The note has Piopio's last answer, cut as side conversations' are, and is marked as Piopio's answer, which
may quote the project's files. The agent's answer to that turn goes to `address` as an answer owed (CN9).

Five wakes in a row without a person's message, and it stops waking; the thread is told to look in Piopio.

### 5.4 Taking over

Your first message in that conversation clears `startedBy`'s report: it no longer wakes the agent. The agent gets one
last note, "Toño took this over", and says so in the thread.

### 5.5 What changes elsewhere

- **26 CL2:** "never assigned to a project" becomes "never works in a project; it may ask Piopio for work in those you
  give it (65)".
- **06 AS2:** the project tools, as §5.2 says.
- **41:** grants held by agents (§5.1), and `others`.
- **63 §9:** the point left open is answered for projects. For connected apps it stays open.

## 6. Cost and safety

- **Someone in a channel writes to a shell.** This is the main risk. It's narrowed four ways: nobody but you can ask
  unless you say so per project, and each person or channel at the level you give it (PA5); a channel starts at
  Questions (PA6); every permission is yours (PA8); and Changes is never more than Auto-edit, in a worktree, with
  commands in the sandbox. Pushing and merging ask, as always.
- **The code goes out to Slack.** Whatever Piopio answers, the thread reads, and a company's administrators may read it
  (CN13). PA14 says so in the thread, and the prompt says who reads it. A project with secrets in its files shouldn't
  have Others can ask.
- **Words that aren't yours.** A request quoted in the conversation is someone else's message, not your go-ahead (64
  BC5). Piopio's prompt says so, as it does for notes.
- **Loops.** Five wakes in a row at most (PA10), five conversations at once (PA13), and the agent can't send to a
  conversation it didn't start.
- **Cost.** Each request is a Build conversation, priced as one, from the agent's budget. A wake is one short agent turn.

## 7. Phases

| Phase | What | Done when | Size |
|---|---|---|---|
| **PA-0 · You, from your DM** | §5.1 without `others`, the tools, the report and the answer owed, taking over. Only the owner can ask | From Slack in private, you ask Rita for a change in Shop; Piopio makes it in a worktree; Rita answers in the DM with the branch | M |
| **PA-1 · Others** | `others` with a level each, quoting the request, PA14, PA15 | Marta, allowed Changes, asks in #shop for a fix; Piopio makes it on a branch; she gets the answer and the branch in the thread | M |
| **PA-2 · What you see** | Details › Projects, the "Started by" bar, the grey lines, the guide's article | The journey in the designs, on the built app | S |

## 8. Tests

- An agent without the project, or a contact the project doesn't name, gets a refusal, and the turn says why.
- A contact allowed Questions who asks for a change gets a Read only conversation; a channel added starts at Questions.
- A contact allowed Changes gets Auto-edit in a worktree, and a push still asks you.
- A request's first message has the person's words exactly as the channel brought them.
- A permission request in that conversation is never offered to the agent.
- The report wakes the right conversation (that person's, or that channel's), once per state, and stops at five.
- The answer after a wake goes to the thread the request came from, after a restart too.
- After you take over, nothing more wakes the agent.
- Past the agent's budget, `project_ask` and `project_send` are refused.

## 9. What this doesn't do

- **The agent doesn't work in the project.** No shell, no files, no Build tools (CL2, CL8).
- **No factories.** Putting work in a factory's queue from a channel stays the GitHub way (§1).
- **No cloud across machines.** An agent on Cloudflare and a project on your Mac don't meet (PA4).
- **No connected apps for others.** 63 §9's open point stays open for them.
- **No approvals from the requester,** however trusted.

## 10. Questions

| ID | Question | Proposed |
|---|---|---|
| PAQ1 | Can others ask for changes at all, or only questions? | Yes, each person or channel at the level you give it, with no plan to approve (PA5, PA6; the user, 2026-12-28) |
| PAQ2 | Should Changes be Ask, to follow each change? | No: Auto-edit in a worktree; Ask stops at the first change while you're away (PA6) |
| PAQ3 | In a DM, a new conversation per request, or the last one? | The last one in that project, asking when unclear (PA12) |
| PAQ4 | Whose budget: the agent's or the project's? | The agent's (PA13) |
| PAQ5 | Should the agent see the project's other conversations, to answer "how is X going?" | Not in this version: only its own (PA2) |
| PAQ6 | An agent on your server and a project on your Mac? | Later, through the Mac Bridge (PA4) |
| PAQ7 | Should the agent read a thread's replies without a mention while a request from it is open? | Not in this version: it needs permission to read the channel (PA15) |
