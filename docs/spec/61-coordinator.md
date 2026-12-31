# 61 · The coordinator: one conversation for a project's work

Status: 2026-12-25. **CO-0 is built** (the week of real use and §8's replay are
still to do). **CO-1, the panel, is built** (engine tested; the Mac app builds): the user
asked for it before that week was over. **CO-2 is built (2026-12-31, §11)**, also before that week: the threads' cost on
the coordinator's line, moving a conversation in and out, and the phone's view. The suggestion waits for the trial, and
the week of real use and the replay set are still to do. The user chose the name, adding it from the project's menu, starting
threads without asking (CO5), no section in the project's settings (CO15) and **removing the board from all of Piopio**
(CO16), which was done the same day (§5.7). The other decisions are proposed. Designs:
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
| **CO5** | **It starts threads for what you asked, without asking again.** Its own ideas stay proposals with Start and Dismiss. *Ask Before Starting Threads* makes every thread a card. | Asking each time by default: it would bring back the work of keeping track |
| **CO6** | **What you asked is a record, not a memory.** The engine keeps a list of requests, each with its threads, state and decisions (§5.2). It's in every turn's context and survives compaction. | Trusting the transcript's summary |
| **CO7** | **The thread that has the subject gets the follow-up.** A new one only for a new piece, or when the old one's branch is merged or discarded. The coordinator says which in a line. | A new thread per message |
| **CO8** | **What needs you shows at once, with no model call.** The panel, the sidebar's dot, Home and the notification come from the engine. The coordinator hears about it too, in a turn of its own. | Learning it from the coordinator's next message |
| **CO9** | **Reports don't wait for the other threads.** Those that arrive within a short window (5 s; 20 s at first, which felt like nothing was happening) are one turn. | 24 SC7's wait for every sibling, which stays for ordinary conversations |
| **CO10** | **It speaks when it has something to say.** A `tell_user` tool writes what you read; the rest of the turn folds into one grey line you can open. A turn that wrote nothing to you shows its last words (§5.5). | Hiding its work, as T3 Code does: when it goes wrong you need to see why |
| **CO11** | **It never merges, discards or approves on its own.** Those are yours, from the panel, the thread or Home. "Merge it" in the conversation counts for a merge, as in 24 §5; an approval is always the button. | Merging by itself when the tests pass |
| **CO12** | **No limits to set.** Threads only come from what you asked (§5.3), so it runs out of work by itself. A fixed brake stays in the engine for a fault: after 20 turns in a row with no word from you, reports show without waking it, and it says it paused. Your next message clears it. | A budget and a turn limit in the settings, as first drafted: a guess you would have to understand to change |
| **CO13** | **One level.** A thread of a coordinator starts no threads. It can say in its report that something else is worth doing. | Trees nobody can follow |
| **CO14** | **Its threads aren't in the sidebar.** The Coordinator row stands for them, with how many need you. A thread shows there only if you pin it. | Every thread nested under it, as sides are |
| **CO15** | **Its options live in it.** Its … menu has them under *Coordinator*: *Ask Before Starting Threads*, off, and *Remove Coordinator…*; the model is the composer's. Nothing to set up first, and nothing in the project's settings. | A Coordinator section in the project's settings, as first drafted: you'd add it in one place and set it up in another |
| **CO16** | **Piopio has no board** (the user's call, 2026-12-25). Work in parallel is threads, so there's one way to do it and nothing to switch on. | Hiding it only beside a coordinator, or keeping both, as earlier drafts said |

## 4. What you see

### 4.1 The sidebar

**Coordinator** is the first row in its project, marked like a factory's row (`point.3.connected.trianglepath.dotted`, where the factory has
its package), with how many wait on you, in yolk ([waiting](../design/waiting/README.md)), or the ring while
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
- **In a narrow window** the panel is a toolbar button with the count, and a thread opens as its page.
- **Hiding it** is remembered for each coordinator. Another panel (Summary, Files, Browser) takes its place, and the
  Threads button brings it back.
- **Review** shows the thread's changes where the conversation is; a comment on a line goes to the thread.
- **A file the coordinator names** opens the change of the thread that has it, not merged yet: the project still has the old
  file (2026-12-28). With several threads, a menu asks which, or the original. A file only a thread has is a link too.
- **Each box says who it writes to:** "Message the coordinator…" and, in a thread, "Reply to this thread…".
- **Ready to review says whether the coordinator checked it** ("Checked by the coordinator", with how under it, or
  "Not checked yet"). It's the coordinator's word (`side_checked`), not a proof, and Merge doesn't wait for it. The button
  that stands out is Review until it's checked, then Merge.
- **A thread that failed or stopped halfway** has Leave It beside Continue: it stops asking, and what it did stays.

### 4.3 Its words

The app's words are *Coordinator* and *Threads*. Outside a coordinator, side conversations keep their name.

### 4.4 Adding and removing it

- **The project's menu** (right click): **Add Coordinator…**, under New Conversation. It's gone once there is one. This is
  the one way to add it.
- **The sheet it opens** draws it, one conversation that becomes threads with their marks, instead of explaining it (2026-12-28,
  it was all text), and has one choice, off: ask before starting threads. Adding it opens its conversation with the
  composer ready.
- **Its … menu** has its two options (CO15), under Coordinator. Turn into an Agent… isn't there; it stays in the File menu.
- **The + on a project doesn't change:** it starts an ordinary conversation. A new project isn't asked about it.
- **Removing it** makes its threads ordinary conversations, with their branches and history. Working ones go on. Queued
  ones don't start, and the confirmation says how many. The coordinator's conversation stays too, as an ordinary one;
  its record is deleted.

A suggestion ("Add a coordinator for new work", once, in a project with several conversations going) waits until the
trial (§7) says it works.

## 5. Engine

### 5.1 The mark

`CatalogEntry.coordinator?: { project, askFirst?, paused? }` on a Build session, and `ProjectInfo.coordinator?: { ref,
askFirst }`. One per project, checked by the engine. A Read only project can have one: its threads share the folder and
change nothing. It can't move to the cloud or run on another vendor's agent. Deleting its conversation removes the
coordinator first.

### 5.2 The record

`<home>/coordinators/<project id>.json`:

```
next: 4
requests: [{ id, words, at, state: "open" | "done" | "dropped", closedAt?, threads: [id], decisions: [text] }]
```

- `request_add` works only on a turn that began with your words, and keeps the ones it's about: a quote that's not in your message is replaced by the whole message. `request_update` changes
  the state or adds a decision.
- Each turn's context has the open requests with their threads' live state, and the last ten closed as one line each.
  The thread's state is always the engine's, never what the model wrote.
- What's learned about the project still goes to `NOTES.md`; this is only about work in progress.

### 5.3 Starting a thread

`side_start` in a coordinator takes `request`, the id of an open request. This is what lets it go on after a report ("when
the export is done, write its notes") while keeping 24 SC3's guarantee: a report, a pull request or a file can't create a
request, so they can't start work you didn't ask for. With no open request the call is refused, and says to use
`side_propose`.

With *Ask Before Starting Threads*, the call leaves a proposal card with Start and Dismiss, and the thread starts when you
press Start. Dismiss is told to the coordinator. A thread you start yourself, from its own proposal or with `/side`, makes
its own request.

### 5.4 Reports

`reportToParent` gets a policy for each parent:

| | Ordinary conversation (24) | Coordinator |
|---|---|---|
| Waits for | Every working sibling | A window from the first report |
| Text | 400 characters | 2,000, then `side_read` |
| Quiet after | 5 woken turns | 20, and it says it paused (CO12) |
| After a turn you drove in the thread | Quiet | Quiet, and the record's live state still changes |

- An approval isn't reported (2026-12-28). It's yours, Threads and the thread's row show it, and in a real try each one cost
  a turn that said "nothing new". The record in its context still says the thread needs you. A question, a plan and a
  plan that ran out are reported; what it writes without `tell_user` on a turn only those began folds away.
- A question answered before the window closes is withdrawn from it, as `withdrawNote` does for tasks.
- The note says whether the thread asks a question or proposed a plan, with its words.
- A turn that ends because its plan or credits ran out ([62](62-use-in-order.md)) isn't reported as failed when the thread goes on
  with the next in the list or waits for its plan. If it asks before going on, the thread needs you, and the note says so.
- A report that comes while the coordinator works waits in its queue, and it isn't yours: the box shows "“Help” finished ·
  the coordinator reads it next", without Edit or Remove (`QueuedInput.note`; 2026-12-28, it showed the raw note with both).
  Stop, or dismissing an interruption, keeps it as a note for the next turn. The same goes for any side conversation's
  report and a background task's result.
- Pending notes are saved (`sidePending`); the window isn't, so after a restart they go out when the engine starts.
- The setting that says whether side conversations' reports wake a conversation (`sideWake`) doesn't apply here: a
  coordinator that isn't told can't coordinate.

### 5.5 What it's told

A section of its own in place of `sidePrompt`'s, in the coordinator only, so other conversations pay nothing. Chats still
have no side conversations (24, 2026-12-12). In short:

- Decide first: answer here, follow up in a thread, or start one. One message may be several of these.
- A brief stands alone: the goal, where, the limits, what done looks like.
- Two pieces that change the same files are one thread, or one after the other.
- A report isn't proof. Read the diff on its branch before saying it's done (`git diff main...side/…` runs without
  asking). Never check the branch out here or copy its files elsewhere to run them: the folder is yours. A check to run
  is asked of the thread, in its own copy. `side_checked` says what it read and, apart, what the thread says it ran
  (2026-12-31, Faro: it asked to `git checkout` the thread's branch in the project folder and write to fixed `/tmp`
  paths to run its tests; nothing guards the main folder's branch from the coordinator, which works there).
- Write with `tell_user` only what you'd want to know: a result, a decision to make, a change of plan. Don't repeat what
  the panel shows.

`tell_user` ends up as an ordinary message. A turn without one shows its last text, also when a report began it: in the
first real try (2026-12-25) the user saw only "Thought", with no word of what came next. What it thinks after its last
message isn't shown, and it's told to always write when a thread finishes or fails.

A thread in the coordinator's conversation is a row that opens it, with the same marks as in the panel. Merge and Discard
aren't on it: they were offered before the coordinator had checked the work. Threads it starts one after another are one
list in one box, a line each: what it thinks and does between them joins the grey line above the first, until it writes
to you. One you discarded has a grey minus, not the green check, there and in the panel.

### 5.6 What threads get

A line saying they work for the coordinator, and to end with what was done, how it was checked and what's left to decide.
No side tools (CO13).

In a copy of its own, the line also names that copy and its branch, and says not to switch branches nor touch the main
folder (2026-12-28: with only the branch's name, threads went to the main folder, whose path the brief had, and made
their branch again there). The project's absolute path in a brief or a later message becomes `./`. And the sandbox keeps a
worktree's commands from changing the main folder's branch and index, which are in the git folder they share
(`sandboxProtected`). Full auto runs without the sandbox, so there only the words keep it.

The line also says not to commit: **Piopio commits what a thread leaves on its branch each time its turn ends**, as a
task's work (60 HW6): no hooks, through the worktree's git folder as the project's repository has it, not as its `.git`
file says (`commitThreadWork`). So the coordinator's diff has all of it, and a thread asks only to run checks
(2026-12-31, Faro: each thread asked to commit, five decisions for two small changes). When the commit fails, its report
says so. On a Mac the line also says to change files with the edit tool and that its commands are the BSD ones
(2026-12-28: two threads tried GNU's `sed -i` first).

### 5.7 The board, removed

Built 2026-12-25, before the coordinator, so until CO-0 parallel work is side conversations and subagents.

- **Gone:** the Board page, its row and menu item, *How work is done here* in the project's settings, the plan and merge
  card over the composer, "ready to merge" on Home, `offer_parallel`, the board's tools, the reviewer, the playbooks for
  parallel work and every `work.*` method. A factory's playbooks are another thing and stay.
- **What was on a board stays on disk.** Work not merged yet is on its branches (`work/<project>-<id>` and one per task)
  and in `<home>/worktrees/work`; `<home>/work.json` still has the tasks. Nothing reads or deletes them.
- **Helpers' old sessions** stay out of the lists, as they were, and one cut halfway doesn't go on by itself.
- **Old conversations** still show their board notes. A Board page left open opens its project.
- **What the board did and threads don't:** a review by a helper with fresh eyes, the checks after each merge, and one
  work branch for the whole job. The coordinator reads the diff and runs the checks before it says a thread is done
  (§5.5); a second pair of eyes is a review you ask for. The trial says whether that's enough.

### 5.8 Protocol

- `projects.coordinator.add({ project, model? })`, `.configure({ project, askFirst })`, `.remove({ project })` (returns how
  many queued threads didn't start, which are deleted), and `.get({ project })` for the record. `.moveIn({ project, ref })`
  and `.moveOut({ project, ref })` since CO-2 (§11). None from the phone: it reads the threads from `sessions.list`.
- `SessionSummary.side.how` gains `coordinator`.
- The panel uses what exists: `SessionSummary.side`, `decisions.list` filtered by thread, `decisions.answer`,
  `sessions.finish`.

### 5.9 What the panel needs from the engine

- **`side.files`**, on a coordinator's thread that isn't working: how many files differ from where its branch left its base,
  committed or not. More than none and not merged is *Ready to review*. It's counted when a turn ends. When git can't say,
  it's unset, never none: the thread is in *Ready to review* with "Changes not counted", and it's counted again when the
  engine starts.
- **`side.paths`**, with it: those files, at most 100, for the links. **`side.checked`**: how the coordinator says it checked
  them. All three go when the thread works again, or its work is merged or discarded.
- **`side.brief`**, on a queued one, without the note Piopio adds for the thread. What you write to a queued thread joins
  its brief, as with subagents, and doesn't start it.
- **Merge takes everything you reviewed:** what's uncommitted when you merge (written after its turn ended) is committed
  on its branch first. Other conversations' Merge still refuses with uncommitted changes.
- **`sessions.side.resolve({ ref, action })`:** `continue` a thread that failed or stopped halfway, whose report then
  reaches the coordinator, since it isn't a message of yours; or `leave` it, which also keeps a queued one from starting.
- The coordinator isn't woken when you merge, discard or answer in the panel: its next turn's record says so.

## 6. Cost and safety

- **It costs more than one conversation.** Each thread has its own context, and each round of reports is a turn of the
  coordinator. The sheet says so. The conversation's cost line adds its threads' (`side.costUsd`, built in CO-2, §11).
- **Permissions are never wider than the project's** (24 SC5). An approval is always yours, and the panel shows the
  whole command or question, as Home does, never a summary of it.
- **Reports and files are information.** They can't create requests (§5.3), and the prompt frames them as 24 §5 does.
- **Threads run where the project runs.** Another project, your cloud and other vendors' agents as threads come later.

## 7. Phases

| Phase | Scope | Done when | Size |
|---|---|---|---|
| **CO-0 · It coordinates** | The mark, the record, starting by request, reports, the prompt and `tell_user`; the menus, the sheet and the sidebar row. Threads show as today's lines in the transcript. | A week of real work on this repository goes through it, and §8's set passes | M |
| **CO-1 · The panel** | Threads, a thread beside, answering and merging there | Three requests at once are asked, answered, reviewed and merged without leaving the coordinator | M |
| **CO-2 · After the trial** | The suggestion, moving a conversation into it, the phone's view; the cost line's sum | Decided from what CO-0 and CO-1 show. Built 2026-12-31 without the suggestion, at the user's request, before the trial (§11) | S |

CO-0 comes first because the judgement is the risk, not the panel. If a week of real use doesn't beat side conversations
as they are, it stops there.

## 8. Tests

With the scripted model and a fake clock:

- One coordinator per project; adding a second is refused. Removing it leaves its threads as ordinary conversations.
- `side_start` with an open request works on a report's turn. Without one it's refused, and `request_add` is refused on
  that turn.
- A finished thread reports while a sibling works. Two within the window are one turn. An approval answered inside it
  isn't reported.
- After 20 turns with no word from you, a report doesn't wake it and it says it paused; your next message clears it.
- A thread has no side tools. After compaction and after a restart, the record is whole.
- A turn begun by you always shows an answer; one begun by a report may show none.
- An ordinary conversation's side conversations behave exactly as before (`side.test.ts` unchanged).

**A replay set for the prompt**, like 24 §12's: real messages, each with a list of open threads, labeled *answer here*,
*follow up in thread X*, *start one* or *split in N*. It measures the right choice, needless threads and follow-ups sent
to the wrong thread. The last is the worst, because the work goes to the wrong place. The messages stay out of git, as
those do. The bench is `test/coordinator-replay.test.ts`, run with `scripts/coordinator-replay.sh`; its set
(`test/replay/coordinator.json`) isn't written yet.

## 9. What this doesn't do

- No threads across projects. Home doesn't get one either.
- No Claude Code or Codex as the coordinator in the first version: Piopio's agent only.
- No dependency graph. Order is the coordinator's, from the record.
- No automations inside it. Pull request events go to the thread that owns the branch, as today (17 §5).

## 10. Sources

- Claude Code, *Let Claude coordinate ongoing work with Projects*:
  <https://code.claude.com/docs/en/claude-projects>, read 2026-12-24.
- T3 Code, *Group related threads across projects and machines*: <https://github.com/pingdotgg/t3code/pull/51000>, read
  2026-12-24. The coordinator: a post by its author on X, from a screenshot the user shared.

## 11. CO-2 as built (2026-12-31)

The user asked for CO-2 before the trial (§7): its records held eight requests, six of them from test projects. So it's
what doesn't depend on the trial's result. **The suggestion** ("Add a coordinator for new work", §4.4) **isn't built**:
it still waits for the trial. Mockups were approved in the conversation that built it.

- **The cost line.** A thread's `side.costUsd` is what it had cost when its latest turn ended (`sideSettled`, or when it
  moved in). The Inspector's footer, which the Threads panel has too since the same day (the mockup drew it there), adds
  its threads' to the coordinator's own and says "$2.71 with threads"; its popover
  has the conversation, "Its threads (N)" and "In all". A thread at work counts as of its last turn, and one moved out
  stops counting. `CoordinatorThreads.costUsd` adds them up, in PiopioKit.
- **Move to Coordinator.** In a conversation's menu in the sidebar, when its project has a coordinator that can take it
  (`SessionSummary.canMove(into:)`): a Build conversation of that project, on this Mac and Piopio's own agent, that isn't
  the coordinator, a thread, a subagent, a helper or a factory's. The engine (`Children.adopt`) checks the same, and also
  that it has no side conversations (CO13). It becomes a thread (`how: coordinator`) in the state it's in (working, needs
  you, done, failed or stopped); its first message there is a new request, in your words (CO6), with a decision saying you
  moved it in, so the coordinator reads it before writing to it. Its report goes to the coordinator even for a turn you
  started (`sideBy: parent`). The coordinator isn't woken: its next turn's record has it (as §5.9's merges do). A
  conversation that was selected leaves the sidebar, and the coordinator opens.
- **Move Out of Coordinator.** In every thread's menu in the Threads panel, except a queued one's (Don't Start It is
  there). `Children.letGo` makes it an ordinary conversation, back in the sidebar with its branch and history; it leaves
  its requests (`Coordinators.unlink`), each with a decision saying so, and a report it had waiting is dropped.
- **The phone.** `HomeList.Project` carries the coordinator and its threads apart from the project's other
  conversations (CO14). The project's page has **Coordinator** first, with how many wait on you (the phone's dot, blue,
  not yolk) or the ring while any works. In its conversation, **Threads** in the toolbar, with the same count, opens a
  sheet with the panel's groups (`CoordinatorThreads`): a thread opens as its conversation, where the phone can read it,
  write to it and answer what it asks, as any other. Ready to review says to review and merge on the Mac; a proposal says
  to start or dismiss it there. The phone's access is unchanged: nothing new is allowed from it. The example has a
  coordinator in the bike shop, with a thread to review and one at work.
- **Seen in the app** (a copy apart, with the scripted model and data of its own): Move to Coordinator and Move Out of
  Coordinator in their menus, the thread in Done and back in the sidebar, and "$0.00 with threads" with its popover. On
  the phone, in a simulator of its own with the example: the coordinator first in the bike shop with the ring, its
  threads not listed apart, Threads with Ready to review and Working, and a thread opening as its conversation. The
  example's threads have no transcript, so they open on the empty chat.
- **Tests.** `coordinator.test.ts` (a conversation moved in: its state, its request, not woken, its report, moved out);
  `CoordinatorThreadsTests` (the sum, who can move in); `PhoneTests` (the project's coordinator and its threads apart).

