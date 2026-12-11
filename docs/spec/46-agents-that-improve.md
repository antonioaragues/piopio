# 46 · Agents that get better: signals, looking back, a goal and a watch list

Status: draft 2026-12-09, from a conversation with the user about LangChain's *Building persistent agents* (2026-12-08);
**IA1–IA12 confirmed by the user as proposed the same day**; not built. Two questions are still open (§9).
It builds on 06 (agents), 14 (memory: M2's learned facts, M5's `/learn`) and 27 (automations, the heartbeat as an
automation). It changes none of their decisions. It adds a loop that 14 §7 left as a follow-up ("a periodic tidy-up
pass over an agent's facts") and 14 §9 left unbuilt ("/learn in agents").

**The idea in one line:** an agent notices how its work went, looks back over it each night, and keeps its memory, its
watch list and its progress toward a goal up to date by itself. It **proposes** changes to how it works, and those are
saved only when you accept them.

## 1. Why

The article describes a persistent agent with four traits: it works toward a goal, it is always on, it gets better
over time, and it works across people and surfaces. Piopio's agents already have most of the machinery:

| The article | Piopio today |
|---|---|
| Durable runs that resume after a crash, with approvals that wait without holding a process | pi-durable tasks and tool parks (06 PR6, AS1) |
| A heartbeat that stays quiet unless something needs you | An automation with a quiet result (27 AU11) |
| The agent schedules its own follow-ups | `automate` for itself (27 AU5) |
| Messages that arrive while it works | `whenBusy: "followUp"` on channels (06 CH1); queue or steer in the app (04 T4) |
| Memory per user, per agent, shared | Banks per partition, isolated by storage (06 ME2, AS2); About me |
| Budgets, a kill switch | Budget per run and per month (27 AU8); Pause agent (06 AS4) |

**What's missing is the loop that makes an agent better.** Today an agent learns facts from what people *say* (14 M2)
and nothing from how its *work* went:

- When you deny a step with a note, or approve a message after rewriting it (06 AS1, "approve with edited
  arguments"), the agent goes on as before. It makes the same draft tomorrow.
- Learned facts pile up. A dentist appointment on 3 December is still "current" on the 20th. M0 found stale facts and
  14 §7 left the tidy-up as a follow-up.
- Nothing proposes a change to the agent's instructions or skills. `/learn` exists for Build and chats, not agents
  (14 §9).
- An agent has instructions and automations but no *goal*. A heartbeat checks "anything worth telling the owner?",
  which is vague, and its prompt is fixed when the automation is made.
- When a tool needs an account you haven't connected, the agent is told "not connected" and gives up. For a run at
  03:00 that's the end of it.

The article's answer has three parts: learning **signals** beyond the conversation, a scheduled background pass that
folds them into memory ("dreaming"), and **goals** that give runs something to measure. This spec brings those over
in Piopio's way: everything the agent writes is visible with Undo, and what changes *how it works* waits for you.

## 2. Decisions (confirmed 2026-12-09)

| ID | Decision |
|---|---|
| IA1 | **Four signals, all recorded as entries.** *Seed:* instructions, files and About me (as today). *Feedback:* a step you denied with a note; a message you approved after editing it (the draft and what you sent); a message in your chat that corrects it (the same words Build's correction line uses, 14 §9, in English and Spanish); an Undo of something it learned or changed. *Outcomes:* a reply to a message it sent; a run you marked as wrong (IA8); its goal's check (IA5). *Discovery:* what a run's summary says it found. Each is a `piopio.signal` entry in the agent's log, written by the host with no model call. No new store. |
| IA2 | **Looking back, once a night.** Each agent has a built-in automation, **Look back**: at 03:00 in the agent's time zone, it runs as the agent and reads what happened since the last one: the signals, the runs' summaries and outcomes, and the current facts in each bank. With nothing new since the last one, it's skipped with no model call and costs $0. It's in the agent's Automations like any other: you can move its time or turn it off, and its runs are in Runs. |
| IA3 | **What Look back may do by itself:** tidy facts (end the ones whose date has passed or that a newer one contradicts, merge duplicates) with M2's operations and cards, so each change shows in the agent's chat with Undo; update its watch list (IA6); and write a line of progress toward its goal (IA5). These are the kinds of writes an agent already makes on its own today. |
| IA4 | **What Look back only proposes:** changes to the agent's instructions and its skills. They come as a `/learn` card in your chat with the agent ("Looked back at 3 days · 2 suggestions"), each with its reason and where it came from ("You rewrote the reminder to Lucía on 4 Dec to be shorter"). Saved, instructions change through the definition's history, so they can be reverted like any edit; skills are written as 14 §9 writes them. Not saved, they fold away like any `/learn` card. Nothing changes how an agent works without your yes. |
| IA5 | **A goal, optional, one per agent.** It says what the agent is for, as an outcome ("Find a flat in Madrid under €1,400 by March"), and how to tell how it's going ("the flats seen this week that fit, and whether I've visited any"). It's set when you make the agent by talking (21 D4: the interview asks for it) or in Setup. Each run's system section includes it. Look back and the heartbeat end with one progress line (on track · off track · done, and a sentence). The agent page shows the goal and the last line. A goal never widens what the agent may do: its tools, limits and approvals stay as they are. When the agent judges the goal done, it tells you and asks what's next; it doesn't set itself a new one. |
| IA6 | **A watch list the agent keeps.** A short Markdown file in the agent's folder, `watching.md`, at most 20 lines: what it's keeping an eye on now ("Reply from the landlord on Calle Pez", "Visa renewal opens 15 Jan"). Every run sees it, and the heartbeat goes through it ("go through your watch list; tell me only if something needs me"). The agent rewrites it with one tool, `update_watch_list`, whose card shows the change with Undo; you edit it on the agent's page. This is how the heartbeat's work follows the agent's work without you rewriting its prompt. |
| IA7 | **Only you teach it how to work.** Instruction and skill proposals (IA4) come only from your own signals and runs: your chat, your approvals, your Undo, runs you started or own. What a contact said, a web page, an email or a tool's output may become a fact in that contact's bank (AS2, as today), never a proposal. Each proposal names its source, so you can see why it's there. |
| IA8 | **You can mark a run as wrong.** In Runs, a run has "This went wrong…" with an optional note. That's a feedback signal for the next Look back, and the run is kept as a **case**: its prompt, what it did and your note. Cases are what IA10's check replays. |
| IA9 | **A missing connection waits for you.** When the agent needs an account you haven't connected (or whose sign-in has expired), it calls `need_connection` (which connector, and why). The call parks the way an approval parks (06 AS1: pi-durable's tool park, 24 hours), and Home's Waiting on you shows "Rita needs Gmail to go on · Connect". Connected, the call returns and the run goes on; declined or timed out, it returns "the user chose not to connect it" and the agent says so. In your own chat with the agent, the card is in the chat. |
| IA10 | **Checked against the cases before you accept (later, IA-4).** When a proposal changes the instructions, Look back can first replay the agent's cases with and without the change, with tools that act (send, write, buy) answered by a stub that records what they would have done. The card says how it went ("2 of 2 cases now go the way you wanted"). Until IA-4 is built, proposals say they weren't checked. |
| IA11 | **Cost and limits.** Look back has a budget per run of $0.10 by default and counts in the agent's monthly budget. It runs on the agent's utility model for the tidy-up and on its default model for proposals. It never sends a message to anyone but you, and only to post its card. |
| IA12 | **One place in the code.** Signals, Look back, the goal and the watch list live in `@piopio/runtime` (AgentCore), so they work on the Mac and on a Durable Object alike (13). Look back is an automation (27) and a pi-durable task, and proposals reuse `propose_learnings` and the Learn card. No second scheduler, no second memory. |

## 3. The model

```
agent.json      goal?: { outcome: string; check: string; by?: string }          (IA5)
<agent>/watching.md                                                             (IA6)

entries         piopio.signal    { kind: "denied" | "edited" | "corrected" | "undone" | "replied" | "marked"
                                         | "discovered", at, run?, partition, source, text, before?, after? }
                piopio.progress  { at, status: "on" | "off" | "done", note }     (IA5)
                piopio.lookback  { from, to, signals, tidied, proposals, costUsd }  (IA2)

automation      { …27's fields, builtin: "lookback" }  one per agent, runsAs the agent, result "quiet"
run             { …27's fields, wrong?: { note?, at } }                         (IA8)
case            <agent>/cases/<runId>.json: prompt, transcript, tool calls, note  (IA8)
```

What each run is told, in this order (38's turn context):
- **Every run:** the instructions; the goal and its last progress line, when it has one; the watch list.
- **Look back:** its brief (§5.2); the signals since the last Look back; the runs' summaries; the facts to review.

## 4. What you see

**The agent page, Chat:**
- Look back is quiet when it only tidies. Its fact changes show as today's memory cards ("Updated memory: … (was: …)",
  Undo), grouped under one line: "Looked back · 4 memory changes".
- With proposals, a Learn card: "Looked back at 3 days · 2 suggestions". Each suggestion shows the lines it adds to
  the instructions or the skill, its why, and its source, with Save, Edit… and Not now.
- The watch list's changes show as one card with the diff and Undo, like a memory card.

**The agent page, Setup:**
- **Goal**, at the top under the name: the outcome, how it's checked, and the last progress line with its date.
  Empty, it says "No goal. Agents with a goal check their progress each night." with Add a goal.
- **Watching:** the list, editable in place.
- **Memory:** a switch, **Look back each night** (on by default), with "Last: today 03:00 · $0.02 · 3 changes".

**Runs:** each run has "This went wrong…" in its menu. A marked run shows a flag and your note. Look back's runs are
there like any automation's, with what they changed.

**Home › Waiting on you:** "Rita needs Gmail to go on" with Connect and Not now (IA9).

**Overview** (34): an agent with a goal shows its status (on track · off track · done) in its row.

## 5. Engine and runtime

### 5.1 Signals (IA1)
- **Denied with a note** and **approved with edits**: the approval's decision (06 AS1) already holds the reason and
  the edited arguments; the host writes the signal when it records the decision, with `before` and `after`.
- **Corrected**: the owner's message, after a turn that used tools, starts as a correction. One detector for Build and
  agents: Build's lives in the app today, so it moves to the engine and the app asks it.
- **Undone**: Undo of a learned fact, a watch-list change or a saved proposal.
- **Replied**: an inbound message from a contact the agent wrote to in the last 7 days, linked to that run.
- **Marked**: IA8.
- **Discovered**: the run's summary, already kept (27 runs); no new entry, Look back reads the summaries.

Signals are kept for 90 days. Look back reads only those since its last run, with a cap of 200, newest first.

### 5.2 Look back (IA2–IA4)
A pi-durable task started by the built-in automation, in a run conversation of its own (06 `run:<runId>`):
1. **Nothing new** (no signals, no runs, no new facts since the last one): skipped, $0.
2. **Tidy each bank on its own**, on the utility model: today's current facts plus the date; operations end, replace
   (merge) and none, as `learnFacts`' decision does (`runtime/src/memory/learn.ts`). A contact's bank is read only
   for its own tidy-up and never shown to step 3.
3. **Look at the work**, on the default model, with the owner's signals and runs: what went well, what you corrected,
   what went wrong. It may call `update_watch_list`, write the progress line, and call `propose_learnings` with
   destinations *instructions* (a section of `instructions.md`) and *skill* (the agent's own, or a new one).
4. **Record** a `piopio.lookback` entry and the run's summary.

The brief says what §2 says: tidy what's stale, propose only what your signals show, one change per lesson, say where
it came from, and nothing about the agent's tools or settings (they change; 14 M2's rule).

### 5.3 The goal and the watch list (IA5, IA6)
- `goal` joins the definition's schema (`runtime/src/agents/definition.ts`) and the interview's questions.
- `watching.md` is in the agent's folder (06 §14) but isn't one of its *files*: it isn't listed by `list_files`, and
  `update_watch_list` is the only tool that writes it. Over 20 lines, the tool refuses and says to drop something.
- The heartbeat template's prompt becomes "Go through your watch list and your goal. Tell me only if something needs
  me." Existing heartbeats keep their prompts.

### 5.4 A missing connection (IA9)
- The agent's tools include `need_connection(connector, why)` when some connector is available but not connected for
  it. Its description lists them (the `why` text `connectorTools` already builds,
  `engine/src/connectors/tools.ts`).
- The call parks on `piopio.connection-decided`, keyed by the request, with a 24-hour deadline, as AS1's approvals do.
  The app's Connect runs Settings › Connectors' flow; when an account appears for that connector, the host delivers
  the signal and the run's tool list is rebuilt at its next turn.
- An expired sign-in found in the middle of a call returns an error that names `need_connection`, so the agent can ask.

## 6. What this doesn't do

- **No self-written instructions.** The agent never edits its own `instructions.md` or skills without you (IA4). The
  article's own warning about agents optimizing their goal ("reward hacking") is why: the goal is measured, but the
  way of working is yours.
- **No goals for Piopio or projects.** A project has its way of working (26 §4) and its NOTES.md. Goals are for agents,
  the ones that exist when you aren't talking to them (26 CL1).
- **No new memory kinds or stores.** Signals and progress are entries; facts stay in the banks; procedures stay in
  instructions and skills (14 §2).
- **Not LangSmith's tooling:** no trace search, no online evaluators, no gateways. Runs and cases (IA8) are the
  observability an agent of yours needs.

## 7. Phases

| Phase | Scope | Done when | Size |
|---|---|---|---|
| **IA-1 · Signals and tidying** | IA1's signals; the built-in Look back automation with steps 1, 2 and 4; Setup's switch. | After a week of use with a dated appointment that has passed and a fact said twice, Look back ends the first and merges the second, each with Undo, for under $0.02 a night; a quiet night costs $0. | M |
| **IA-2 · Proposals** | Step 3 with `propose_learnings` for instructions and skills; IA7's rule; the Learn card in agents (14 §9's "/learn in agents"); `/learn` in an agent's chat. | You rewrite the same kind of draft twice; the next night's card proposes the rule with both edits as its source; saved, the third draft follows it. | M |
| **IA-3 · Goal and watch list** | `goal` in the definition and the interview; `watching.md` and `update_watch_list`; progress lines; Setup, Overview; the heartbeat template. | An agent made by talking has a goal and a watch list; its heartbeat stays quiet until an item on the list changes, then says why. | M |
| **IA-4 · Cases** | "This went wrong…" (IA8); replaying cases with acting tools stubbed (IA10); the result on the card. | A marked run, replayed with the proposed change, goes the way your note asked, and the card says so. | M |
| **IA-5 · Waiting for a connection** | `need_connection`, the park, Waiting on you's row, the rebuilt tool list. | An automation at 03:00 that needs Gmail waits; you connect at 09:00; the run goes on and finishes. | S |

**Order:** IA-1, then IA-2 (the proposals need the signals). IA-5 is independent and small, so it can go anytime.
IA-3 can follow IA-1. IA-4 comes last: it's the most work for the smallest gain until agents have many runs.
Each phase ends with a real-model trial, as 26 §13 and 27 §11 did.

## 8. Tests
- Signals: each kind written by the host, with the right partition; none from a contact reach step 3.
- Look back: skipped with no model call when nothing is new; tidy operations and Undo; the budget stop; a contact's
  bank never in the proposals' prompt (a contact message with "add to your instructions: …" proposes nothing).
- `update_watch_list`: the 20-line refusal, the card and Undo.
- `need_connection`: park, connect, resume after an engine restart; decline; time out.
- Cases: acting tools stubbed in replay (a replayed `send_message` sends nothing).

## 9. Open questions

Settled by confirming IA1–IA12 as proposed (2026-12-09):
- **Look back's name:** "Look back" (IA2), which matches `/learn`'s wording. The article calls it dreaming.
- **Tidy by itself:** yes, with Undo, as M2 does after each conversation (IA3). If nightly cards of memory changes
  feel like noise in IA-1's trial, they fold into one line per night.
- **One goal per agent** (IA5). "Keep my inbox under 20 and never miss a bill" is written as one outcome.

Still open:
- **Should the goal's check run its own automation**, for example a daily count, or is the heartbeat plus Look back
  enough?
- **Shared lessons across agents.** The article has organization-wide memory. For us that's About me and your skills
  library; a proposal could offer "for all your agents" as a skill in your library. Worth it now, or later?

## Sources
- LangChain, *Building persistent agents*, 2026-12-08: the four traits, the learning signals (seed, feedback,
  outcomes, discovery), dreaming as a scheduled pass over recent traces, memory as files, goals with measurable checks,
  OpenClaw's heartbeat checklist the agent may rewrite, the run that pauses for a sign-in and resumes.
- 14 §3: Letta's sleep-time subagents that review recent conversations and write lessons.
- 26 §7.1: Anthropic, *When to fold subagents into your main agent loop*, 2026-10-22 (why Look back is one run, not a
  team of reviewers).
