# 65 · Agents that ask for work: an agent takes requests from its channels to Piopio in your projects

Status: **proposed 2026-12-28. Pressure-tested against the code 2026-12-30 (§11):** that review changes PA2, PA5, PA12,
PA13 and the phases, and adds PA16–PA21. **PA-0 is built (2026-12-31, §12)**, its screens with it (design B).
**PA-1 is built (2026-12-31, §13)**, its sheet with levels with it
([docs/design/agent-projects](../design/agent-projects/README.md), round 2), for teams with people who don't write code. It comes from
the user's question of whether a Piopio agent can start work in a project from Slack, and from their answer to "no, not
directly": give an agent one or more projects, and let it talk to Piopio there. The agent is the way in, through its
channels; Piopio does the work.

It builds on 26 (CL2, CL3 and CL8: agents are contacts, Piopio works in projects, `ask_agent` is the bridge), 41 (the
outside way in: `start` / `send` / `stop`, conversations marked "from <client>"), 63 (channels, and CN15: in a channel
nobody is the owner), 24 (a report that wakes the conversation it belongs to), 64 (a message isn't your word) and 56
SF21 (a factory trial's confinement, which PA16 reuses).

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

**Where the value is** (§11, F12). For you alone, the phone app (57) already reaches your projects, with signed
approvals; Rita adds little there. The new thing is **your team asking about the code, and later asking for changes,
without you in the loop for every question.** The phases follow that (§7).

## 2. What Piopio has today

Checked in the code on 2026-12-28, and again on 2026-12-30 (§11).

| Piece | Today | What's missing |
|---|---|---|
| Someone outside starting work in a project | 41's way in, built to MS1 (`outside/work.ts`): `start`, `send`, `wait`, `stop`. A grant is **one** `OutsideScope` per client: one access for all its projects (`read_only` / `supervised` / `full`), a project list, a monthly budget. Supervised is capped at Ask (hard-coded), continues only its own conversations, and asks for a worktree only if the client sets `worktree`. At most 5 working at once per grant. A grant expires 30 days after its last use. The client's words are framed as "an outside agent working for the user" | A level per project and per asker; a cap at Auto-edit; a worktree that is always there; words framed as someone else's request |
| Marking where a conversation came from | `startedBy: { client, grantId, access }`, the sidebar's "from <client>" line and the "Started by" bar (41 PM7) | The person and the place behind the agent, and where to answer |
| A conversation's report waking another | A side conversation's report wakes its parent (`reportToParent`, `sessions/children.ts`), at most `WAKE_LIMIT` (5) times in a row without you. Both are Build conversations | Waking an agent's conversation, which runs in the agent runtime (pi-durable), not the engine's sessions |
| An agent answering later | An answer owed is kept by operation (63 CN9), for the turn the message started. `send_message` goes to a person or the owner | Answering in the thread a request came from, after another turn |
| Who can make an agent do what | AS2 (`refusalFor`, `runtime/src/agents/safety.ts`): the owner everything, a contact an allowlist (`AGENT_TOOL_ACCESS`), a peer what isn't the owner's. A channel is one more contact (`place:slack_<id>`); names from Slack are information, never permission (63 §9). A tool missing from the table stops the agent from starting | A rule for project tools that depends on the project and on who asks |
| What a Build conversation reaches | Even in Read only: the user's connected apps (mail, calendar, Drive: reads don't ask), `web_fetch` to any site, past the network filter (`tools/chat-profile.ts`). Commands run with your sign-ins (git, `gh`, Keychain) and, in your own projects, an open network (39) | A way to run a conversation for someone else without your apps, your sign-ins or the open network |
| A confined conversation | A factory trial's (56 SF21, `factories/trial.ts`): `TRIAL_TOOLS` only (files, commands, `web_search`), network filtered, commands signed out, `git push` has no address, no coding agents | Using it outside factories |
| Files with secrets | `SECRET_NAMES` (`sessions/remote-build.ts`): `.env*`, keys, credentials, kept out of a cloud copy | Keeping them out of answers that go to a channel |
| Approvals from a channel | The owner's DM, with the whole content, if Approve from here is on (CN10) | Approvals of a Build conversation the agent started |

## 3. Decisions

All proposed. *(2026-12-30)* marks what §11 changed or added.

**What the agent gets**

| ID | Decision | Instead of |
|---|---|---|
| **PA1** | **You give an agent projects.** In its Details › **Projects**, none by default. Each with a level: **Questions** (Piopio answers in Read only) or **Changes** (Piopio changes files in a worktree of its own, in Auto-edit). Never Full auto. | The agent working in the folder (CL8 holds), or every project at once |
| **PA2** | **41's work, not 41's grant.** *(2026-12-30)* The agent's projects are kept in its definition (§5.1), with a level per project and per asker, and no expiry. The engine runs them through the same functions as 41's `start`, `send` and `stop` (checks, budget, busy, attempts), given a cap at Auto-edit, a worktree always, and the framing of PA7. In Settings › Permissions › Outside agents they're listed under "Your agents", read from the definition. *Until 2026-12-30 this said "a grant of 41 held by an agent". A grant has one access for all its projects, one grant per client, an expiry after 30 days, Supervised hard-coded to Ask and OAuth tokens: none of it fits.* | A grant of 41, stretched; or a second way in with rules of its own |
| **PA3** | **Piopio does the work.** What the agent starts is a Build conversation in the project, with Piopio and its prompt, and the tools PA16 allows. It's in the sidebar, marked "from Rita · Slack · Marta", and you can take it over (PM7). The agent gets no shell, no files and no project tools. | Giving agents Build's tools (CL2) |
| **PA4** | **The agent and the project on the same machine.** Both on this Mac, or both on your server (33). An agent on Cloudflare doesn't see its projects, and Details says so. **On this Mac, it works while the Mac is awake** (PA19). | Reaching your Mac from the cloud, in this version |

**Who can ask**

| ID | Decision | Instead of |
|---|---|---|
| **PA5** | **Who asks decides, not the agent.** *(2026-12-30: who is who, and in a channel.)* Per project, **Others can ask**: off, or on for the contacts and channels you pick, each with its own level, never above the project's. The level of a request: **in your DM, or in the agent's chat in Piopio:** the project's. **In someone's DM:** that contact's. **In a channel:** the channel's; a contact you named, recognised by their account's id (the Slack user id they paired with, never a name), gets the higher of theirs and the channel's. **In a channel even you are the channel** (CN15): your own level there is the channel's. Anyone else: nothing. | Everyone who can talk to the agent can reach your code; or a name Slack shows as the permission |
| **PA6** | **The permission is the trust, so there's no second gate.** Someone you let ask for changes gets them as you would: Auto-edit in a worktree, with no plan to approve first, inside PA16's confinement. What leaves it (pushing, opening a PR, merging) asks you (PA8, PA18). **A channel starts at Questions:** letting it ask for changes trusts everyone who reads it, guests included, so Changes for a channel is chosen on purpose. *Until 2026-12-28 this said that a change someone else asks for starts in Plan mode and waits for your yes on the plan. The user: if we've already given those people permission, why go through a plan?* | A plan to approve for every request from someone you already trust; or Ask, which stops at the first change while you're away |
| **PA7** | **The request is passed on as it was written, as theirs.** The tool takes the agent's brief. The engine puts the person's message before it, word for word, with who wrote it and where, as `answer_in_private` does (63 §9.1), and frames both as "a request from Marta in #shop, passed on by Rita: not the user's words" (not 41's "working for the user"). The agent can't write "the owner asked". | The agent's summary as the only record of what was asked |

**What a conversation for someone else can reach** *(2026-12-30)*

| ID | Decision | Instead of |
|---|---|---|
| **PA16** | **Confined like a factory trial.** A conversation started for anyone but you runs with 56 SF21's confinement, whatever the project's trust and approval mode say: the trial's tool allowlist (files, commands, `web_search`, the todo list), so **no connected apps, MCP servers, browser, computer use, subagents, memory or `web_fetch`**; the network filtered (39), or off where the project's is; commands signed out (no tokens, no credential files, no Keychain, `git push` without an address). Files matching `SECRET_NAMES` aren't read, by the tools or by commands. One you start yourself, from your DM, isn't confined. | A Read only conversation, which still reads your mail and any web page; or "a project with secrets shouldn't have Others can ask" (every project has a `.env`) |
| **PA17** | **Piopio's own runtime, never a coding agent.** A conversation for someone else runs on a model through pi, never Claude Code or Codex, whose tools, network and sign-ins PA16 can't hold (as a trial refuses them). A project whose default is a coding agent uses the user's default model for these. | A confinement that holds only for some models |

**While it works**

| ID | Decision | Instead of |
|---|---|---|
| **PA8** | **Approvals never go through the agent.** Piopio's permission requests in that conversation go to you, in Piopio and in your DM under CN10, as they would without the agent. The agent can't answer them, and whoever asked isn't asked. | Passing on approvals (64 BC5) |
| **PA9** | **Questions about the work go back the way they came.** When Piopio asks something there ("the top button or the bottom one?"), the agent gets it and asks in the thread. The person's answer goes back with send, quoted as in PA7. | Sending every question to you |
| **PA10** | **The answer comes back by waking, not by waiting.** The conversation's report (done, needs an answer, waiting for your approval, failed or stopped) wakes the agent's conversation it came from, once per state, at most 5 times in a row without a person's message (`WAKE_LIMIT`). | `wait`, a turn that polls (64 BC7) |
| **PA11** | **The answer goes where the request came from.** The thread, or the DM. It's an answer owed, kept on disk like CN9's, and it survives a restart. | `send_message` to your preferred channel |
| **PA12** | **One thread, one conversation, and only who may adds to it.** *(2026-12-30: who may.)* What's written later in that thread goes to the same conversation, queued, never steering (BC4), **if its author's level (PA5) is at least the conversation's.** Otherwise Rita says "Only Marta can add to this one" and offers a Questions conversation of their own. In a DM, which has no threads, the agent goes on in the last one it started in that project, and asks when there could be more than one (BC3). | A new conversation per message; or anyone who mentions Rita in a thread steering a conversation that changes files |
| **PA15** | **In a channel's thread, only what mentions the agent reaches it.** It reads only mentions in a channel (63 §9), so a follow-up there says @Rita. The rest of the thread is people talking, and goes nowhere. In a DM everything reaches it. | Reading the whole channel, which 63 §9 decided against |
| **PA18** | **What "done" is for someone else's change: a draft PR, after one yes of yours.** *(2026-12-30)* A branch on your Mac means nothing to Marta. When a Changes conversation for someone else finishes, the engine (not a command: they're signed out) offers you one card: the diff, the checks' result, and **Push and open a draft PR**. The thread says "Ready, waiting for Toño to open the PR", then gets the PR's link. A per-project switch, **Open draft PRs without asking**, off by default, skips the card: a draft PR on a new branch is easy to close. Merging always asks. | Ending at a local branch; or an approval in the middle of the work for `git push` |
| **PA21** | **Taking over keeps the thread told of the end.** *(2026-12-30)* After you take over, the agent isn't woken by each state, but the thread still gets the end (done with its PR, or stopped), unless you choose **Don't tell the thread** on the bar. | Marta never hearing what became of her request |

**Limits**

| ID | Decision | Instead of |
|---|---|---|
| **PA13** | **A budget of its own per project, inside the agent's.** *(2026-12-30)* Each project the agent has gets a monthly cap (default $20) that counts in the agent's (AS3) too. At a project's cap only the project tools refuse: the agent goes on talking. Others also have **a cap per asker**: 10 requests a day, and 1 conversation working at a time each, queued after it. Your own requests don't wait behind others': the 5 at once (`MAX_WORKING`) count others' only. *Until 2026-12-30 it was the agent's budget alone: a busy channel would have spent it and left Rita answering everyone with AS3's canned line.* | The project's own spending; or the agent's budget alone |
| **PA14** | **What it sends to a channel, others read.** In a channel, the agent says before the first answer that its answer will be read there, and Piopio's prompt is told who reads it. | Sending a channel whatever Piopio wrote for you |
| **PA19** | **Say when it can't answer.** *(2026-12-30)* On this Mac, a mention made while it sleeps is lost once Slack stops retrying (63 §9.1). Details › Projects says "Rita answers in projects while this Mac is awake; on your server, always", and a request answered late starts with "Sorry, I was off". For a team, the server is the place (33). | A team that learns it from silence |
| **PA20** | **Worktrees don't pile up.** *(2026-12-30)* A Questions conversation has none. A Changes one for someone else whose PR is merged or closed, or that's idle 14 days, is archived with its worktree (52), and its branch kept. | One worktree per Slack message, forever |

## 4. What you see

The screens would show Rita, with the project *Shop*, in a Slack workspace with a #shop channel. They're to be designed
before anything is built.

### 4.0 Three places, one request

A request lives in three places, each with its own part:

| Where | Who's in it | What's in it |
|---|---|---|
| **The Slack thread** | The people, and Rita | The request; Rita's "I've asked Piopio"; what Piopio asks, through her; the answer at the end, with the PR. What people say to each other there too, which Rita doesn't get unless it mentions her (PA15) |
| **Rita's conversation** | Rita, with that person (a DM) or that channel (63 CN8, §9) | Every request she passes on and every report that wakes her. There's one per channel, so several threads share it: each request carries the thread it came from (§5.3) |
| **Piopio's conversation in the project** | Piopio, and you if you take over | The work: the request and what was added later, quoted with who wrote it; reading, changes, commands, the diff, the branch |

- **The thread isn't a mirror of Piopio's conversation.** The work, its steps and its diffs stay in Piopio. The thread
  gets what someone waiting needs: that it started, what Piopio asks, what it's waiting for, and the result with its
  PR. Rita writes it for the thread, from Piopio's answer, without leaving out what went wrong.
- **Piopio's conversation isn't a mirror of the thread either.** It gets the request and what's written to Rita later in
  that thread by someone who may add to it (PA12), quoted (PA7), not the rest.
- **They link to each other.** Rita's last answer in the thread has a link that opens the conversation in Piopio, which
  only you can open. In Piopio, the "Started by" bar links back to the thread.

### 4.1 Giving it a project

- **Details › Projects,** under Can use: "Projects Rita can ask Piopio for work in". **Add project** lists yours.
- **Each row:** the name, the level (**Questions** / **Changes**), the month's spend against its cap, and **Others can
  ask** (off / the contacts and channels it's on for, each with its level; a channel added starts at Questions). A line
  under it says what this means: "You and Marta can ask for changes. #shop can ask questions. Their conversations can't
  use your apps or your sign-ins".
- **On Cloudflare,** the section says "Rita can reach these projects only while she runs on this Mac". **On this Mac,**
  "…while this Mac is awake" (PA19).

### 4.2 Asking, from Slack

> @Rita the export button in the shop doesn't do anything, can you look?

- **Rita answers in the thread at once:** "I've asked Piopio in Shop. I'll answer here." If whoever asked may only ask
  questions and asked for a change, she says so, and offers to ask Piopio what's wrong instead. If they've used their
  day's requests, or one of theirs is still working, she says so (PA13).
- **A follow-up in the thread** says @Rita, or it doesn't reach her (PA15). One from someone who may not add to it gets
  "Only Marta can add to this one" (PA12).
- **When it's done,** in the same thread: what Piopio found or did, in its words, and the PR once it's open (PA18).
- **When Piopio asks something,** Rita asks it in the thread, with the options numbered (CN11).
- **When it waits for you,** the thread says "Waiting for Toño's approval". Nothing more until it moves.

### 4.3 In Piopio

- **The conversation** is in Shop's list, with "from Rita · Slack · Marta" under its title. Its first message shows the
  request quoted, with who and where, then Rita's brief. A line says "Confined: no apps, no sign-ins, filtered network"
  (PA16).
- **The "Started by" bar** says "Rita started this for Marta in #shop" and offers **Take over**. From your first message
  it's yours: the agent is no longer woken by each state, the thread is told "Toño has taken this over", and it still
  gets the end (PA21). Taking over lifts the confinement only after you confirm it on the bar.
- **In Rita's chat** a grey line: "Asked Piopio in Shop · Export button ›", which opens the conversation.

### 4.4 Approvals

A permission Piopio asks for (a command outside the sandbox, a site the filter refused) is the conversation's usual
card, with one line on top: "Marta asked for this in #shop, through Rita". The end of a change is PA18's card. In your
DM they come under CN10, with buttons only if the whole content fits.

## 5. Engine

### 5.1 The agent's projects

Kept in the agent's definition, so they move with it (and stop working where the project isn't, PA4):

```ts
projects?: {
  project: string;            // the engine's project id
  level: "questions" | "changes";
  budgetUsd?: number;         // PA13; default 20
  draftPrs?: boolean;         // PA18's switch; off
  others?: { who: string; level: "questions" | "changes" }[]; // contact ids and `place:slack_<id>`
}[]
```

A contact is matched by the account id it paired with (63), never by a name. The engine's `start` / `send` / `stop`
from `outside/work.ts` are split from their grant: they take a small policy (cap, worktree always, framing, budget and
busy counters), which 41's grants and this spec each give. 41's behaviour doesn't change.

### 5.2 Tools

In the agent's conversations, only when it has a project:

| Tool | What it does |
|---|---|
| `project_ask` | Start a conversation with Piopio in one of its projects: `project`, `title`, `brief`. Checks PA5 and PA13, quotes the person's message (PA7), starts in Read only (Questions) or in Auto-edit in a worktree (Changes), at the level of whoever asked, confined (PA16) and on pi (PA17) unless it's you. Returns the conversation's id. |
| `project_send` | Add to one it started, if PA12 lets its author: the person's words quoted, and the agent's. Queued, never steering. |
| `project_stop` | Stop one it started, asked by its requester or you. |
| `project_list` | The ones it started for whoever it's talking with (that person, or that channel), with their state, the latest first. |

`wait` isn't offered: the report wakes the agent (§5.3). Neither are 41's reading tools: the agent sees only its own
conversations (PAQ5).

In AS2 they're tools of their own in `AGENT_TOOL_ACCESS`, with a check that `refusalFor` can't make from the caller
alone: the owner may use them as the project allows, a contact or a channel only for a project whose `others` names
them, at their level, and a peer never.

### 5.3 The report

A conversation an agent started carries `startedBy: { kind: "agent", agentId, project, person, place, address, level,
confined }`. `address` is where the request came from, so the answer can go there (PA11).

When its state changes (done, needs an answer, waiting for approval, failed, stopped), the engine adds a note to the
agent's conversation for that person or place, with a prefix that marks it as not a person's words (`NOTE_PREFIX`
grows `[Project]`), and wakes it through the agent runtime (a new bridge: today's waking is between Build
conversations). The note has Piopio's last answer, cut as side conversations' are, and is marked as Piopio's answer,
which may quote the project's files. The agent's answer to that turn goes to `address` as an answer owed (CN9).

Five wakes in a row without a person's message, and it stops waking; the thread is told to look in Piopio.

### 5.4 Taking over

Your first message in that conversation stops the wakes for each state; the end still goes to the thread (PA21). The
agent gets one note, "Toño took this over", and says so in the thread. The confinement stays until you lift it on the
bar.

### 5.5 What changes elsewhere

- **26 CL2:** "never assigned to a project" becomes "never works in a project; it may ask Piopio for work in those you
  give it (65)".
- **06 AS2:** the project tools, as §5.2 says.
- **41:** its work functions take a policy instead of reading the grant (§5.1); nothing it does changes.
- **56 SF21:** the trial's confinement becomes a session option others can use, not a factory's.
- **63 §9:** the point left open is answered for projects. For connected apps it stays open.

## 6. Cost and safety

- **Someone in a channel writes to a shell.** This is the main risk. Narrowed so: nobody but you can ask unless you say
  so per project, each person or channel at the level you give it, recognised by account id (PA5); a channel starts at
  Questions (PA6); only who may adds to a conversation (PA12); the conversation can't reach your apps, your sign-ins or
  the open network (PA16), on a runtime that holds it (PA17); and what leaves the Mac asks you (PA8, PA18).
- **What PA16 doesn't stop.** Someone allowed Changes can make Piopio run whatever the sandbox allows, with a filtered
  network: build scripts, tests, a dependency's install script. That's the trust PA6 gives, said in the line under the
  row (§4.1).
- **The code goes out to Slack.** Whatever Piopio answers, the thread reads, and a company's administrators may read it
  (CN13). PA14 says so in the thread, and the prompt says who reads it. Secrets files aren't read (PA16); a secret
  written in the code itself can still be quoted.
- **Words that aren't yours.** A request quoted in the conversation is someone else's message, not your go-ahead (64
  BC5). Piopio's prompt says so, as it does for notes (PA7). The project's own files can carry words for the agent; the
  note marks them as Piopio's answer, and in a channel the agent has a contact's rights.
- **Loops.** Five wakes in a row at most (PA10), five conversations at once (PA13), and the agent can't send to a
  conversation it didn't start.
- **Cost.** Each request is a Build conversation, priced as one: a question about the code is often $0.20–1, a change
  several dollars. It's paid from the project's cap inside the agent's, with a cap per asker (PA13). A wake is one
  short agent turn.

## 7. Phases

*(2026-12-30: reordered for where the value is, §1, and so that the riskiest part comes last.)*

| Phase | What | Done when | Size |
|---|---|---|---|
| **PA-0 · Questions, for your team** | §5.1 with Questions only, `others` included; the confinement as a session option (PA16, PA17); the tools; quoting (PA7); the report and the answer owed; PA12 to PA15; a plain Details › Projects row | Marta asks in #shop how the export works; Piopio answers in Read only, confined; she gets it in the thread. Pedro, not named, gets nothing; Toño in #shop gets the channel's level | M |
| **PA-1 · Changes** | Changes for you and for others, the worktree always, PA18's card and draft PR, PA20, taking over (PA21) | Marta, allowed Changes, asks in #shop for a fix; Piopio makes it, confined; Toño opens the draft PR with one yes; the thread gets its link | M |
| **PA-2 · What you see** | Details › Projects in full, the "Started by" bar, the grey lines, the guide's article | The journey in the designs, on the built app | S |

## 8. Tests

- An agent without the project, or a contact the project doesn't name, gets a refusal, and the turn says why.
- A contact allowed Questions who asks for a change gets a Read only conversation; a channel added starts at Questions.
- A Slack user whose display name is "Marta" but whose id isn't the contact's gets the channel's level, not Marta's.
- The owner writing in a channel gets the channel's level.
- In a thread of a Changes conversation, a mention from someone with Questions isn't added to it.
- A contact allowed Changes gets Auto-edit in a worktree, and a push still asks you.
- A conversation for someone else has no connected apps, no `web_fetch` and no memory; its commands have no `gh` token
  and can't reach a site off the filter's list; it can't read `.env`.
- A project whose default model is Claude Code starts these on the user's default model.
- A request's first message has the person's words exactly as the channel brought them, framed as theirs.
- A permission request in that conversation is never offered to the agent.
- The report wakes the right conversation (that person's, or that channel's), once per state, and stops at five.
- The answer after a wake goes to the thread the request came from, after a restart too.
- After you take over, nothing wakes the agent but the end, which reaches the thread.
- Past a project's cap, `project_ask` and `project_send` are refused and the agent still answers messages; an asker's
  eleventh request of the day is refused.

## 9. What this doesn't do

- **The agent doesn't work in the project.** No shell, no files, no Build tools (CL2, CL8).
- **No factories,** for now (PAQ8). Putting work in a factory's queue from a channel stays the GitHub way (§1).
- **No cloud across machines.** An agent on Cloudflare and a project on your Mac don't meet (PA4).
- **No connected apps for others.** 63 §9's open point stays open for them; PA16 keeps them out of these conversations.
- **No approvals from the requester,** however trusted.

## 10. Questions

| ID | Question | Proposed |
|---|---|---|
| PAQ1 | Can others ask for changes at all, or only questions? | Yes, each person or channel at the level you give it, with no plan to approve (PA5, PA6; the user, 2026-12-28), confined (PA16) |
| PAQ2 | Should Changes be Ask, to follow each change? | No: Auto-edit in a worktree; Ask stops at the first change while you're away (PA6) |
| PAQ3 | In a DM, a new conversation per request, or the last one? | The last one in that project, asking when unclear (PA12) |
| PAQ4 | Whose budget: the agent's or the project's? | A cap per project inside the agent's, and one per asker (PA13) |
| PAQ5 | Should the agent see the project's other conversations, to answer "how is X going?" | Not in this version: only its own (PA2, §5.2) |
| PAQ6 | An agent on your server and a project on your Mac? | Later, through the Mac Bridge (PA4) |
| PAQ7 | Should the agent read a thread's replies without a mention while a request from it is open? | Not in this version: it needs permission to read the channel (PA15) |
| PAQ8 | *(2026-12-30)* A project with a factory: should Changes from others go to it instead, which already confines, checks and opens draft PRs? | Not first: a factory's job takes minutes and a brief to approve, and the thread wants a conversation. Once PA-1 is used, compare (56) |
| PAQ9 | *(2026-12-30)* Should you be able to give Changes without PA16's confinement, to someone you trust as you trust yourself? | No: their words come through a channel you don't control (64 BC5); take over to lift it (§4.3) |
| PAQ10 | *(2026-12-30)* Are $20 a month per project and 10 requests a day per person the right defaults? | To check with the first weeks of real use |

## 11. Pressure test, 2026-12-30

A read of this spec against the code and against 41, 56 and 63. Each finding, how serious it is, and where it went.

| # | Finding | How bad | Where it went |
|---|---|---|---|
| F1 | **A Read only conversation isn't read only for your data.** In the code, a Build conversation in Read only still has your connected apps (reads don't ask) and `web_fetch` to any site. "@Rita ask Piopio what Toño's last emails say" from #shop would have worked, and `web_fetch` can carry the code out in a URL. | Critical | PA16 |
| F2 | **Changes runs with your sign-ins and an open network.** Auto-edit runs commands in the sandbox without asking, and in your own projects the network is open (39) and `git`, `gh` and the Keychain are yours. "Commands in the sandbox" didn't stop `curl -d @.env`. | Critical | PA16, PA18 |
| F3 | **Anyone in the thread could steer a change.** PA12 put every later @Rita in the thread into the same conversation, so someone with Questions could add to a conversation in Auto-edit started by someone with Changes. | High | PA12 |
| F4 | **Who is Marta in a channel?** 63 §9 says names from Slack are never permission, and CN15 that in a channel even the owner is a contact. PA5 gave levels to people in channels without saying how they're recognised, or what the owner gets there. | High | PA5 |
| F5 | **Coding agents escape any confinement.** If the project's default is Claude Code or Codex, the conversation runs with their own tools and sign-ins. A factory trial refuses them for that reason. | High | PA17 |
| F6 | **41's grant doesn't fit.** One `OutsideScope` per client (one access for all projects), Supervised hard-coded to Ask, a worktree only if asked, expiry after 30 days, words framed as "working for the user". "Grows one field" understated it: it needs a level per project and per asker. | High (to build) | PA2, PA7, §5.1 |
| F7 | **The agent's budget alone lets a channel silence it.** At 100% (AS3) the agent stops answering anything. Build conversations cost far more than chat, so a busy channel would spend it first. | Medium | PA13 |
| F8 | **A change for someone else ended nowhere useful.** Marta got "a branch" that exists only on your Mac; pushing asked you in the middle. The real end, a PR, wasn't designed. | Medium | PA18 |
| F9 | **"A project with secrets shouldn't have Others can ask"** rules out almost every project: they all have a `.env`. | Medium | PA16 (`SECRET_NAMES`) |
| F10 | **Taking over left the thread hanging.** After your first message the requester never heard the end. | Low | PA21 |
| F11 | **A Mac asleep loses mentions,** said in 63 §9.1 but not here, where a team relies on it. Worktrees per request piled up. | Low | PA19, PA20 |
| F12 | **PA-0 gave the least value first.** For you alone, the phone app (57) already reaches your projects; the new thing is the team, and Questions is where it's safest. Changes for others, the riskiest, went in the same phase as quoting. | Product | §1, §7 |
| F13 | **Waking an agent's conversation is new plumbing,** not `reportToParent`: agents run in pi-durable, conversations in the engine's sessions. §2 hid it as one missing row. | Size | §2, §5.3 |

## 12. PA-0, as built (2026-12-31)

**Built, in the engine and the agent runtime; tested with the faux model, not yet with a real Slack or a real model.**
Its screens came the same day: Setup › Projects and the Who Can Ask sheet (design B), and a Projects row in its details.

- **The definition** (`runtime/src/agents/definition.ts`): `projects: [{ project, level: "questions", others?: [{ who,
  level }], budgetUsd? }]`. Validation: each project once; `others` names contacts (not the owner) or channels the agent
  answers in. The Mac app keeps the field when it saves a definition (`AgentDef.projects`).
- **Who may ask** (`levelFor`, `runtime/src/agents/projects.ts`), as PA5 says. The tools are offered only in a
  conversation where someone may ask (`offeredIn`): someone the project doesn't name isn't offered them at all.
- **The tools**: `project_ask`, `project_send`, `project_stop`, `project_list`, in AS2's table as contact-yes, peer-no;
  each checks the project and who asked. What the person wrote is read from the message that started the turn, a
  channel's (with who, where and the address to answer) or one typed in Piopio, never from the model (PA7).
- **The conversation** (`engine/src/agent-projects.ts`): Build, in the project, Read only, marked "from <agent>" with 41's
  line and bar. The first message quotes the person and frames it as theirs, then the brief.
- **Confined** (`engine/src/confined.ts`, PA16, PA17) for anyone but you: `QUESTION_TOOLS` only (read, grep, find, ls,
  todo, web_search); reads only inside the project, by the file's real place; `SECRET_NAMES` files aren't read and grep
  leaves their lines out; no learn cards; never a coding agent (the default model, or the first of Piopio's own).
- **Limits** (PA13): $20 a month per project by default; others 10 a day each, one working at a time each, 5 at once.
- **The report** (PA10, PA11): when the conversation stops working, a note (`[Project]`, `PROJECT_ENTRY`) wakes the
  agent's conversation the request came from, once per state; on a channel it's an answer owed like a message's
  (`AgentChannels.report`), in Piopio a turn. The agent's chat shows it as a grey line.

**Where it differs from §3:**

- **No commands in PA-0.** Questions don't need them, and without `bash` neither the network nor your sign-ins are
  reachable, so PA16's network filter and signed-out commands have nothing to hold yet. `git log` and the like come with
  PA-1, with secrets kept out of commands too (the sandbox's profile, not only the tools).
- **Taking over** (PA21, §5.4) isn't built: writing in the conversation doesn't stop its reports.
- **A report lost to a stop**: if the engine stops between the conversation's end and the note, that note isn't sent.
  The answer owed after it is kept (CN9).
- **PA14's first line in a channel** is in the agent's prompt, not enforced.

## 13. PA-1, as built (2026-12-31)

**Built; tested with the faux model and macOS's real sandbox, not with a real Slack, model or GitHub.** The Who Can
Ask sheet sets the project's level, each person's and channel's (Off, Questions, Changes) and `draftPrs` (round 2).

**Who it's for** (the user, 2026-12-31): teams with people who don't write code (support, product, sales). A team of
developers, each with their own environment, has GitHub for this. So for anyone but you Piopio is told they may not
write code: plain words, no code or file paths unless they ask, and a change said as what they'll see; the agent words
it again the same way.

- **Levels**: `level` and each `others` entry take `"changes"`; `draftPrs` is the project's switch. `project_ask` takes
  `change: true` for a change; someone who may only ask questions is refused with words the agent passes on, and so is
  their `project_send` to a change (PA12).
- **A change** is a Build conversation in a worktree of its own (`<agent>/<title>-xxxx`), Auto-edit. A project that
  isn't a git repository can't take one.
- **Confined** for anyone but you (`confined: "changes"`): a factory trial's tools (`CHANGE_TOOLS`), commands in the
  sandbox, signed out, the network filtered, and kept from files that hold secrets by Seatbelt (`secretRules`: no
  reading or writing them; macOS only, elsewhere no command runs). The file tools work only inside the worktree and
  don't open secrets. A plain command runs without asking; one with a reason to ask waits for you (PA8,
  `confinedChangeAnswer`).
- **Its end** (PA18): when the turn ends with work in the worktree, the agent is told it waits for you, and a card waits
  on Home (`agentpr:<conversation>`): **Open Draft PR** commits what's left, pushes the branch with your sign-in and
  opens a draft with "Asked by … through …" at its foot; **Not Now** tells the agent. With `draftPrs`, the draft opens
  without the card.
- **Taking over** (PA21): your first message in it tells the agent once; from then on only its pull request's link goes
  back.
- **Tidying** (PA20), every two minutes with the pull requests: a change whose pull request was merged or closed loses
  its worktree.

**Where it differs from §3:**

- **PA20's 14 idle days** aren't built: archiving removes the local branch, so only a change whose work is on GitHub
  (its pull request merged or closed) is archived.
- **PA18's card** shows the branch and sends you to the conversation for the diff; it doesn't show the diff or the
  checks itself.
- **Lifting the confinement** after taking over (§4.3, §5.4) isn't built: it stays confined.
- **The owner's own changes** end in the same card, not only someone else's: from Slack there's no other way to open the
  pull request.
- **Pull request events** (17 §5) reach a change as they reach any conversation: with the project's Act, its fixes are
  pushed when a turn ends.
