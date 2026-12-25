# 61 · The coordinator: one conversation for a project's work

Status: draft 2026-12-25, not built. The user chose the name, the two ways to add it (§4.4) and asked for this spec;
decisions CO1–CO14 are proposed and §10's questions are open. Designs:
[docs/design/coordinator](../design/coordinator/README.md).

It comes from the user's question about Projects in Claude Code and the version T3 Code's author is building, whose goal
is to "manage lots of related work from one 'thread', without having to jump around to keep track of it all".

It builds on 24 (side conversations: the threads are these), 26 CL3 and CL11 (Piopio organizes a project's work; no
separate router), 57 and 59 (decisions, answered away from their conversation) and 17 (Watchdog, pull request events).

**The idea in one line:** a project can have one conversation where you ask for everything; it does small things itself,
gives each piece of work its own thread, and tells you what needs you.

## 1. What others do

Read 2026-12-24; none was run.

- **Claude Code's Projects** (public beta): one ongoing conversation per project, with a coordinator. It answers quick
  questions, starts a thread for new work or sends a follow-up to the thread already in that area, and says which.
  It sees what threads report, not every step. A panel groups them: Ready for review, Waiting on you, Working, Landing,
  Idle, Resolved. An approval is answered in its thread. The conversation works from recent messages, recent threads and
  the project's memory, not its whole history.
- **T3 Code:** agents can start, read and write to other threads, and related threads can be grouped (an experiment,
  merged 2026-12-08). The coordinator isn't out. Its author says that most of the work is in the system prompt, and
  that its difference is that you don't see the top agent's work: it talks to you only through tool calls.

## 2. What Piopio has today

Checked in the code on 2026-12-25 (`sessions/children.ts`, `tools/side.ts`).

| Piece | Today | What's missing |
|---|---|---|
| **Starting work apart** | `side_start`: its own conversation, in a worktree in a git project | Refused unless the turn began with your words, and its rule is "only when you ask for separate work" |
| **Following it** | `side_send`, `side_read`, `side_stop` | A rule to prefer the thread that already has the subject |
| **Reports** | A `[Side]` note wakes the parent | It waits until **no** sibling is working, so one long thread holds back all the news |
| **Its length** | The first 400 characters of the last answer | Enough to know it ended, not to judge it without `side_read` |
| **Going on without you** | 5 woken turns in a row, then notes are quiet | With several threads, five is one round |
| **At once** | 4, the rest queued | Fixed |
| **Answering** | `decisions.list` and `decisions.answer` already serve Home and the phone | A place that shows them for one project's threads |
| **Finishing** | Merge, Discard on the side's line (`sessions.finish`) | The same in one list |
| **What was asked** | Only the transcript, which compaction summarizes | A record that doesn't depend on it |

So the machinery exists. What's new is the rule for when to use it, how reports arrive, a record and a panel.

## 3. Decisions (proposed)

| ID | Decision | Instead of |
|---|---|---|
| **CO1** | **A project may have one coordinator; it isn't another kind of project.** You add it and remove it. Everything else in the project works as before, with or without it. | Two kinds of project, chosen when it's made |
| **CO2** | **It's Piopio, in an ordinary Build conversation marked as the project's coordinator.** It works in the project's folder with the project's permissions. It isn't one of your agents (26 CL1). | A new runtime, or an agent with a name |
| **CO3** | **It does small things itself.** A question, a look at the code or a small single change is done there. A piece of work with its own result gets a thread. | A router that never works, dropped with Dispatch (17, 26 CL11) |
| **CO4** | **A thread is a side conversation** (24), with its worktree, permissions and tools. What changes is who may start it and how it reports. | A second kind of child session |
| **CO5** | **It starts threads for what you asked, without asking again.** Its own ideas stay proposals with Start and Dismiss. *Ask me each time* makes every thread a card. | Asking each time by default: it would bring back the work of keeping track |
| **CO6** | **What you asked is a record, not a memory.** The engine keeps a list of requests, each with its threads, state and decisions (§5.2). It's in every turn's context and survives compaction. | Trusting the transcript's summary |
| **CO7** | **The thread that has the subject gets the follow-up.** A new one only for a new piece, or when the old one's branch is merged or discarded. The coordinator says which in a line. | A new thread per message |
| **CO8** | **What needs you shows at once, with no model call.** The panel, the sidebar's dot, Home and the notification come from the engine. The coordinator hears about it too, in a turn of its own. | Learning it from the coordinator's next message |
| **CO9** | **Reports don't wait for the other threads.** Those that arrive within a short window (20 s to start with) are one turn. | 24 SC7's wait for every sibling, which stays for ordinary conversations |
| **CO10** | **It speaks when it has something to say.** A `tell_user` tool writes what you read; the rest of the turn folds into one grey line you can open. A turn with nothing new for you ends in silence. | Hiding its work, as T3 Code does: when it goes wrong you need to see why |
| **CO11** | **It never merges, discards or approves on its own.** Those are yours, from the panel, the thread or Home. "Merge it" in the conversation counts for a merge, as in 24 §5; an approval is always the button. | Merging by itself when the tests pass |
| **CO12** | **Two limits on going on without you:** money its threads and itself spend since you last wrote ($5 by default, editable) and 20 woken turns. At either, running threads finish their turn, nothing new starts, and it asks you. | A count of 5 |
| **CO13** | **One level.** A thread of a coordinator starts no threads. It can say in its report that something else is worth doing. | Trees nobody can follow |
| **CO14** | **Its threads aren't in the sidebar.** The Coordinator row stands for them, with how many need you. A thread shows there only if you pin it. | Every thread nested under it, as sides are |

## 4. What you see

### 4.1 The sidebar

**Coordinator** is the first row in its project, with a count and the blue dot when threads need you, or the ring while
any works. Under it are your own conversations. The coordinator doesn't read, steer or list them, except through
`read_conversation` as any conversation can.

### 4.2 The conversation and the Threads panel

- **On the left**, a conversation like any other. Starting threads shows them as rows with their live state. The rest of
  its work is one line ("Checked 2 reports and ran the export tests ›").
- **On the right, Threads**, open by default, in this order; empty groups don't show:
  - **Needs you:** an approval or a question, answered there; a thread that failed or stopped in the middle, with
    Continue; a proposal, with Start and Dismiss.
  - **Ready to review:** finished, with changes on its branch: Review and Merge, and Discard in its menu.
  - **Working:** its live line. Queued ones say so.
  - **Done:** merged, discarded, or finished with nothing to merge. Folded.
- **A thread opens in the panel's place**, with its brief on top ("The coordinator asked"), its transcript and its own
  composer. What you write there goes to the thread. ↗ opens it as a full page.
- **In a narrow window** the panel is a toolbar button with the count.

### 4.3 Its words

The app's words are *Coordinator* and *Threads*. Outside a coordinator, side conversations keep their name.

### 4.4 Adding and removing it

- **The project's menu** (right click): **Add Coordinator…**, under New Conversation. It's gone once there is one.
- **The project's settings**, a Coordinator section: Add…, or its options (starting threads, threads at once, spending
  without you, model) and Remove….
- Both open the same sheet, which says what changes and what doesn't, and asks only how threads start. Adding it opens
  its conversation with the composer ready.
- **The + on a project doesn't change:** it starts an ordinary conversation. A new project isn't asked about it.
- **Removing it** makes its threads ordinary conversations, with their branches and history. Working ones go on. Queued
  ones don't start, and the confirmation says how many. The coordinator's conversation stays too, as an ordinary one;
  its record is deleted.

A suggestion ("Add a coordinator for new work", once, in a project with several conversations going) waits until the
trial (§7) says it works.

## 5. Engine

### 5.1 The mark

`CatalogEntry.coordinator: true` on a Build session, and `ProjectInfo.coordinator?: { ref }`. One per project, checked
by the engine. The options live with the project. A Read only project can have one: its threads share the folder and
change nothing.

### 5.2 The record

`<home>/coordinators/<project id>.json`:

```
requests: [{ id, words, at, state: "open" | "done" | "dropped", threads: [id], decisions: [text] }]
```

- `request_add` works only on a turn that began with your words, and keeps the ones it's about. `request_update` changes
  the state or adds a decision.
- Each turn's context has the open requests with their threads' live state, and the last ten closed as one line each.
  The thread's state is always the engine's, never what the model wrote.
- What's learned about the project still goes to `NOTES.md`; this is only about work in progress.

### 5.3 Starting a thread

`side_start` in a coordinator takes `request`, the id of an open request. This is what lets it go on after a report ("when
the export is done, write its notes") while keeping 24 SC3's guarantee: a report, a pull request or a file can't create a
request, so they can't start work you didn't ask for. With no open request the call is refused, and says to use
`side_propose`.

With *Ask me each time*, the call leaves 24's offer card and the thread starts when you press the button.

### 5.4 Reports

`reportToParent` gets a policy for each parent:

| | Ordinary conversation (24) | Coordinator |
|---|---|---|
| Waits for | Every working sibling | A window from the first report |
| Text | 400 characters | 2,000, then `side_read` |
| Quiet after | 5 woken turns | CO12's limits |
| After a turn you drove in the thread | Quiet | Quiet, and the record's live state still changes |

- An approval or question answered before the window closes is withdrawn from it, as `withdrawNote` does for tasks.
- The note says whether the thread waits for an approval or for an answer. Today both say "waiting for an approval".
- Pending notes are saved (`sidePending`); the window isn't, so after a restart they go out as soon as it opens.

### 5.5 What it's told

A section of its own in place of `sidePrompt`'s, in the coordinator only, so other conversations pay nothing. Chats still
have no side conversations (24, 2026-12-12). In short:

- Decide first: answer here, follow up in a thread, or start one. One message may be several of these.
- A brief stands alone: the goal, where, the limits, what done looks like.
- Two pieces that change the same files are one thread, or one after the other.
- A report isn't proof. Read the diff or run the check before saying it's done.
- Write with `tell_user` only what you'd want to know: a result, a decision to make, a change of plan. Don't repeat what
  the panel shows.

`tell_user` ends up as an ordinary message. If a turn that began with your words ends without one, its last text is
shown, so you always get an answer.

### 5.6 What threads get

A line saying they work for the coordinator, and to end with what was done, how it was checked and what's left to decide.
No side tools (CO13) and no board tools: one job isn't split in two places.

### 5.7 Beside the board

The board (26) splits one job inside a conversation; the coordinator keeps many jobs. In this version the coordinator has
no board tools and the board works as today in the project's other conversations. CQ1 asks whether to join them.

### 5.8 Protocol

- `projects.coordinator.add({ project, start? })`, `.configure`, `.remove`; `projects.coordinator.get` for the record.
- `SessionSummary.side.how` gains `coordinator`.
- The panel uses what exists: `SessionSummary.side`, `decisions.list` filtered by thread, `decisions.answer`,
  `sessions.finish`.

## 6. Cost and safety

- **It costs more than one conversation.** Each thread has its own context, and each round of reports is a turn of the
  coordinator. The sheet says so. The conversation's cost line adds its threads'.
- **Permissions are never wider than the project's** (24 SC5). An approval is always yours, and the panel shows the
  whole command or question, as Home does, never a summary of it.
- **Reports and files are information.** They can't create requests (§5.3), and the prompt frames them as 24 §5 does.
- **Threads run where the project runs.** Another project, your cloud and other vendors' agents as threads come later.

## 7. Phases

| Phase | Scope | Done when | Size |
|---|---|---|---|
| **CO-0 · It coordinates** | The mark, the record, starting by request, reports, the prompt and `tell_user`; the menu, the sheet and the sidebar row. Threads show as today's lines in the transcript. | A week of real work on this repository goes through it, and §8's set passes | M |
| **CO-1 · The panel** | Threads, a thread beside, answering and merging there, the settings section | Three requests at once are asked, answered, reviewed and merged without leaving the coordinator | M |
| **CO-2 · After the trial** | The suggestion, moving a conversation into it, the phone's view, CQ1 | Decided from what CO-0 and CO-1 show | S |

CO-0 comes first because the judgement is the risk, not the panel. If a week of real use doesn't beat side conversations
as they are, it stops there.

## 8. Tests

With the scripted model and a fake clock:

- One coordinator per project; adding a second is refused. Removing it leaves its threads as ordinary conversations.
- `side_start` with an open request works on a report's turn. Without one it's refused, and `request_add` is refused on
  that turn.
- A finished thread reports while a sibling works. Two within the window are one turn. An approval answered inside it
  isn't reported.
- At the money or turn limit nothing starts, and your next message clears it.
- A thread has no side or board tools. After compaction and after a restart, the record is whole.
- A turn begun by you always shows an answer; one begun by a report may show none.
- An ordinary conversation's side conversations behave exactly as before (`side.test.ts` unchanged).

**A replay set for the prompt**, like 24 §12's: real messages, each with a list of open threads, labeled *answer here*,
*follow up in thread X*, *start one* or *split in N*. It measures the right choice, needless threads and follow-ups sent
to the wrong thread. The last is the worst, because the work goes to the wrong place. The messages stay out of git, as
those do.

## 9. What this doesn't do

- No threads across projects. Home doesn't get one either.
- No Claude Code or Codex as the coordinator in the first version: Piopio's agent only.
- No dependency graph. Order is the coordinator's, from the record.
- No automations inside it. Pull request events go to the thread that owns the branch, as today (17 §5).

## 10. Open questions

- **CQ1.** The board: leave both, as §5.7, or show the board's tasks in the Threads panel and drop the Board row in
  projects with a coordinator? Proposed: leave both now and decide after the trial. Joining them early means merging two
  ways of reviewing and merging.
- **CQ2.** Is *On its own* right as the default (CO5)? Proposed: yes, with CO12's limits.
- **CQ3.** Are $5 and 20 turns the right limits? They're guesses until CO-0 measures a normal day.
- **CQ4.** On a subscription there are no dollars to count. Proposed: the turn limit alone, and say so in the settings.

## 11. Sources

- Claude Code, *Let Claude coordinate ongoing work with Projects*:
  <https://code.claude.com/docs/en/claude-projects>, read 2026-12-24.
- T3 Code, *Group related threads across projects and machines*: <https://github.com/pingdotgg/t3code/pull/51000>, read
  2026-12-24. The coordinator: a post by its author on X, from a screenshot the user shared.
