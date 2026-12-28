# 64 · Between conversations: know about the others, write to one, wait for it

Status: **BC1–BC17 and the designs confirmed by the user 2026-12-28**, with knowing as the first phase. **Nothing is
built.** It comes from the user's question about Claude Code's sessions, which write to each other, and from their
pointing out that what matters first is that one notices another is on the same subject or files. Designs:
[docs/design/between-conversations](../design/between-conversations/README.md).

It builds on 24 (side conversations: their notes, waking and its limit), 14 M4 (reading other conversations), 31 CA12
(Piopio's tools in coding agents) and 61 (the coordinator, which stays as it is).

**The idea in one line:** a conversation notices when another is on the same subject or the same files and tells you;
and you can ask it to tell that one something, or to go on when it finishes or commits.

## 1. Why

Two conversations you opened yourself often depend on each other: one is changing the files the other needs. Today you
watch the first, and copy what it says into the second.

What the user saw in Claude Code (2026-12-28, in their screenshots):

- **It noticed.** Asked "where are we with FA-1?" in a new session, it answered that another had it started and was
  waiting for the user, and that a third had uncommitted changes in four files this work would touch.
- **It told, and it waited.** It passed the user's go-ahead and two notes to that session, which couldn't write code until
  the third had committed; the third said it would send the hash.

**How it noticed,** from that session's own steps: nothing told it. It ran `git status`, saw changes that weren't its own,
listed the other sessions, searched their transcripts, read one, and put it together. It's the model's judgement with
three reading tools. It worked because it thought of looking, and whose the files were was worked out from what the
sessions said.

Three parts are useful: **knowing**, **telling** and **waiting**. Knowing comes first, as it's what makes the other two
come up at all. The risk is in agents that talk without you: they spend tokens and go in circles, and a go-ahead that
arrives secondhand isn't one.

## 2. What Piopio has today

Checked in the code on 2026-12-28.

| Piece | Today | What's missing |
|---|---|---|
| Writing to another conversation | `side_send`, only to its own side conversations (`ownSide` in `sessions/children.ts` refuses the rest) | Any other of the project |
| Hearing from another | A side conversation's report wakes its parent (`reportToParent`), at most 5 turns in a row without you | The same for one that isn't its child |
| Reading another | `search_conversations`, `read_conversation`, and `@conversation` in the composer | A list of the ones working now. The search is described for when you refer to another conversation, not for finding out |
| Changes that aren't its own | The prompt says the folder may have some, never to overwrite them, and to stop if files change (`build-prompt.ts`) | Whose they are, and where to ask |
| Whose a file is | Nothing. A conversation's changes are the folder against its first checkpoint (`changes` in `runtimes/build.ts`) | §5.6. In a shared folder, what another conversation changed since then counts as this one's: Commit has it selected, under "Changed in this session" |
| Its place in the queue | `submit` with `whenBusy: "followUp"`, and `withdrawQueued` takes one back | – |
| Whose words a turn began with | `yourTurn`: a note's prefix (`NOTE_PREFIX`) isn't yours | A prefix for these |
| Knowing about a commit | Nothing. `git.commit` serves the app's button and knows the folder, not the conversation; an agent's commit is one more command | §5.4 |
| Coding agents | Claude Code, Codex and Antigravity get the side tools in a Build conversation (`piopioTools`) | The new ones, the same way |

## 3. Decisions

**Knowing**

| ID | Decision | Instead of |
|---|---|---|
| **BC12** | **The engine knows which conversation changed each file,** from its edits and from what its commands left changed. It holds until the change is committed, or merged when it's in a worktree. | The model working it out from transcripts, as Claude Code does |
| **BC13** | **It's told when it matters: before its first change to a file another one has changed and not committed.** That edit is held once, with whose it is and since when; if it goes on, the next one goes through. | A list in every turn, which costs tokens and is ignored; or a lock, which would stop you for a change that doesn't clash |
| **BC14** | **It looks when the subject could be somewhere else:** you ask how something is going, or for a piece of work with a name, or there are changes nobody told it about. A rule in the prompt, and reading tools that work on any turn. | A model in the background comparing conversations: a cost in every turn, for a few that need it |
| **BC15** | **It tells you, with a link, and proposes; it doesn't act on the other.** Writing or waiting needs your yes (BC1). What it read is said as what the other one says, and when. | Sorting it out between agents |
| **BC16** | **Reading only, so there's nothing to turn on.** Settings › Memory › Past conversations, off, stops the search by subject; whose a file is stays, as it says no words of yours. | A setting of its own |
| **BC17** | **Commit, Changes and Revert use it too.** Another conversation's files aren't "Changed in this session" nor selected in Commit: they're in a group with its name. | Leaving it for later: today they can go into the wrong commit |

**Telling and waiting**

| ID | Decision | Instead of |
|---|---|---|
| **BC1** | **Only when you ask, in your own message.** A turn begun by a note, a report or another conversation can't write to one or start waiting. | Letting agents decide when to talk |
| **BC2** | **It goes at once, with no card.** You asked for it, and its row shows the exact words. While the other hasn't read it, **Take Back** removes it. | A confirmation each time: carrying the message again, with one more step |
| **BC3** | **If more than one could be the one you mean, it asks.** `@` names one exactly. | Guessing: work told to the wrong conversation is the worst mistake here |
| **BC4** | **A message never interrupts.** It's read when the other's turn ends. If the other is idle, it starts a turn. | Steering, which stays yours |
| **BC5** | **A message isn't your word.** It can't approve, commit, merge or push, or start a side conversation; it's told so. Your go-ahead for those is given where they happen. | Passing on approvals, as in the screenshots |
| **BC6** | **What it causes has the narrower permissions of the two,** until you write in the conversation that got it. | The receiver's: a Read only conversation could change files through one in Full auto |
| **BC7** | **Waiting is the engine's, not the model's.** Its turn ends, nothing is spent, and it's woken once. | A turn that polls |
| **BC8** | **Two things to wait for: it finishes, or it commits.** | Conditions in words, which need a model to judge them |
| **BC9** | **The answer comes back by waiting, never by a message.** "Ask it and tell me" is a message and a wait. The other has nothing to send, so there's no back and forth. | A reply tool, with limits on loops |
| **BC10** | **The same project, on this Mac.** Your Build conversations, worktrees included, whichever agent runs them. | Every conversation |
| **BC11** | **The coordinator keeps to its threads** (61 §4.2). It neither writes to your other conversations nor waits for them, but it can get a message, which adds nothing to its record. | A second way for it to give work |

## 4. What you see

The screens show two conversations, *Export menu* and *New toolbar*, that change the same files.

### 4.0 It notices

- **The same subject.** You open a conversation and ask "Where are we with the Export menu?". It answers with where it
  is: "It's started in **Export menu**, which is waiting for your answer since 11:40", what's asked there, and what could
  get in its way. The names are links. Its search is a grey line, "Looked in 2 conversations ›".
- **The same files.** Before changing one: a grey line, "New toolbar changed Toolbar.tsx 4 min ago, not committed ›", and
  in its answer what it proposes: wait for the commit, do the part that doesn't touch it, or go on. You choose.
- **If they don't clash,** it may go on, and says so when it's done. In a worktree there's nothing to overwrite: the edit
  isn't held, and the line says the two will meet when they're merged.
- **In Commit,** the files of others are apart: "Changed by New toolbar", not selected. One that both changed is in "Changed
  by this and New toolbar", not selected either, with its diff one click away.

### 4.1 Asking

> Tell @New toolbar that Export stays on the right, and go on here once it commits.

- **The message is a grey line:** "Message to New toolbar · waiting for its turn to end", with **Take Back**. It opens
  to the words sent, and the name opens the conversation. After it's read: "Message to New toolbar · read".
- **The wait is a line on top of the message box:** "Waiting for New toolbar to commit", with **Stop Waiting**. It's
  where queued messages show, so it's in view wherever you've scrolled. Two waits are two lines.
- **You can go on talking there.** The wait doesn't block the conversation, and what you write doesn't end it.
- **In the sidebar** it has no mark: it isn't working, and it isn't waiting for you.

### 4.2 In the other conversation

"Message from Export menu ›", a grey line that opens to the words, open the first time. Its answer is written there, for
you. It isn't sent anywhere.

### 4.3 When it happens

- **It commits:** "New toolbar committed · 4c1d9e2 ›" in the one that waited, with the commit's title and its files
  under it, and it goes on. If the commit is on a branch this folder doesn't have, the line says so: "on
  `new-toolbar`, not in this folder yet".
- **It finishes:** "New toolbar finished ›", with its last answer.
- **It finishes without a commit, and you asked for a commit:** nothing wakes. The line says "New toolbar finished, no
  commit yet". An agent usually stops to ask you before committing.
- **It needs you:** the line says "New toolbar needs your answer", with yolk and **Open**. Nothing wakes for this either:
  only you can answer.
- **It fails or is stopped:** a wait for it to finish ends and says so. A wait for a commit goes on, and its line says it.
- **It's deleted, or moves to your cloud:** the wait ends and says why.

### 4.4 Permissions

When BC6 makes a conversation ask for something it would do by itself, the question says why: "Export menu asked for
this, and it's on Ask".

## 5. Engine

### 5.1 Tools

`conversations_now` is in every Build conversation of yours, side conversations, the coordinator and its threads
included: it only reads. The other three aren't in side conversations (they have a parent to report to), subagents, a
coordinator and its threads, factories, automations, chats or agents.

| Tool | What it does |
|---|---|
| `conversations_now` | This project's others: id, title, working / needs the user / idle, branch and folder, and the files it has changed and not committed (§5.6). At most 20, the latest first. With `path`, only those that changed it. It works on any turn. |
| `conversation_send({ to, message })` | Queues the message. Refused outside your turn (BC1), to itself, to its own side conversations (says to use `side_send`), and past 3 in a turn. |
| `conversation_wait({ id, until: "finished" \| "commit" })` | Keeps the wait and returns at once; the turn should end. If the other is idle, `finished` returns its last answer now. Refused if the other already waits for this one, directly or through others. |
| `conversation_unwait({ id })` | Ends it. Works on any turn. |

`side_send`'s sentence in the prompt and this group's are told apart by one rule: the ones this conversation started,
and the ones it didn't.

### 5.2 A message

- **What enters the other:** `[Conversation] “Export menu” (id) says:`, the words with `> ` on each line, and a last line
  saying it comes from another of the user's conversations: information, not the user's word, with nothing approved.
- **`Conversation` joins `NOTE_PREFIX`,** so `yourTurn` is false there. That alone refuses side conversations, messages
  and waits on that turn.
- **BC5 in the prompt, BC6 in the engine.** That a commit needs your word is told to the model, as today; the engine
  holds the permissions.
- **Local stays local** (14 Q1): a conversation that only ran on this Mac's models can't write to one on another model,
  and what it answered isn't brought back to one. The rule is `historyBridge`'s `allowed`.
- **It counts toward the other's waking limit** (`WAKE_LIMIT`), with its side conversations' reports. Past it, the
  message is shown and read on your next message there.

### 5.3 The narrower permissions

`CatalogEntry.actingFor?: { id, title, mode }` is set when a message enters the model, and cleared by `youWrote`. While
it's set, the mode the runtime reads is the narrower of the two: Read only, Ask, Auto-edit, Full auto, in that order. It
never changes `entry.approvalMode`, so the message box still shows yours. The mode is the sender's when it sent it, so
changing it later doesn't widen it.

**To check first:** Piopio's agent reads the mode for each call. Claude Code and the ACP agents are given it when a turn
starts (`claude-code.ts`, `acp.ts`), so theirs has to be set before the message goes in and put back after. If an agent
can't, a message with narrower permissions is refused there, with why.

### 5.4 Waiting

- **Kept in the entry:** `waitsFor?: [{ id, until, since, head? }]`, so it survives a restart. When the engine starts,
  one whose condition was met meanwhile goes off then.
- **`finished`:** idle, with nothing queued, no side conversation or subagent of its own working, no wait of its own, and
  not going on with another model (62). It's what `watchChild` knows for a child, for any conversation.
- **`commit`:** `HEAD` in the other's folder is looked at before and after each command it runs, and around the app's
  Commit there. If it moved to a new commit descended from the old one, that's it. Several commits in one command are
  one note. A checkout, a reset or a pull isn't one: the new commits must have been made since the command began, and a
  merge alone doesn't count.
- **The app's Commit has to say whose it is:** `git.commit` takes only a folder today, so it gains the conversation it
  was pressed in.
- **Two conversations in one folder:** looking around the command, and not watching the folder, is what says whose commit
  it is. If both run a command at the same moment, it can be told of the other's. The note names the commit, so the model
  can see it isn't the one it expected.
- **A commit you make in a terminal isn't seen,** since no conversation made it. The line stays until you stop it.
- **The note** is `[Conversation] “New toolbar” (id) committed 4c1d9e2 …`, sent as side reports are: it wakes the one that
  waited, in its queue if it's busy. It has its own permissions there, since you asked it to go on: BC6 is for messages.

### 5.5 Protocol and app

- `sessions.changes` gains `by?: { ref, title, at }` in each file, for Commit and Changes (BC17). A file with no known
  owner is as today.
- `SessionSummary.waitsFor?: [{ ref, title, until, state }]`, for the line on the message box. `state` is the other's:
  working, needs you, or finished with no commit.
- `git.commit` gains an optional `ref` (§5.4).
- `sessions.between.takeBack({ ref, message })` and `sessions.between.unwait({ ref, id })`.
- A message's row reads its state from its tool result: waiting, read or taken back.
- `ItemRenderer` draws `[Conversation]` as `[Side]`'s grey line. An older app shows it as text.

### 5.6 Whose a file is

- **A record for each folder:** `path → [{ conversation, at, how: "edit" | "command" }]`, saved with the engine's data. A
  file and its worktrees' copies are known by the repository's path, so a branch and the main folder can be compared.
- **Edits are exact:** they come from the call's path (`edit`, `write`, a coding agent's own), when it ended well.
- **Commands are looked at around,** as §5.4 does with `HEAD`: which files `git status` lists, and their size and time,
  before and after. If two conversations had a command running at once, the file is both's, "may have changed".
- **It ends** when the file is committed or goes back to how `HEAD` has it; in a worktree, when it's merged or discarded.
- **Yours are nobody's.** What you change in an editor has no owner, and the prompt's rule about changes it didn't make
  still covers it.
- **Holding an edit (BC13)** is in `tool_call`, where `guards.ts` already stops a repeated failure: once for each file and
  conversation, and again only if the other changes it after. The result says who, when, whether it's working now and
  `conversations_now` or `read_conversation` to know more. A command that writes isn't held: it's told in its result.
- **Coding agents:** Claude Code has the same place (`beforeTool` in `claude-code.ts`). The ACP agents say what they edit
  when they ask for permission; what they do without asking is told with their next message. To check with each.
- **Not a git folder:** the record works, and ends when the conversation is deleted.

### 5.7 The same subject

- **The rule in the prompt,** next to the one about changes it didn't make: before starting a piece of work with a name, or
  when asked how something is going, look at `conversations_now` and search its name. Once, not in each turn. A follow-up
  of what this conversation is doing isn't a reason to look.
- **The search** is the one there is, over the project's messages. It needs the subject's words: the same thing under
  another name isn't found. The files are the other way in.
- **Local stays local:** one that only ran on this Mac isn't quoted to another model, as today. That it has changed a file
  is said, with its title.
- **What it reads is information,** as `UNTRUSTED` says today. That another conversation says it's done isn't that it is.

## 6. Cost and safety

- **Knowing costs a look:** a line of rule in the prompt, a short list when it looks, and no model call of its own. Whose a
  file is costs a `git status` before and after each command, to be measured in a big repository; past 100 ms it's done
  only after.
- **A message to an idle conversation is a turn there, and a wait that ends is a turn here.** Nothing is spent between.
- **It can't go in circles:** a message needs your turn, a wait wakes once, and circles of waits are refused.
- **What a web page or a file says can still end up in a message,** if it fools the model during a turn of yours. It
  would show in both conversations, arrive as information, and act with the narrower permissions.

## 7. Phases

| Phase | Scope | Done when | Size |
|---|---|---|---|
| **BC-0 · Knowing** | §5.6 and §5.7, `conversations_now`, the held edit, and Commit and Changes with whose each file is | In a new conversation, "where are we with X?" finds the one that has it; a second conversation stops before overwriting the first; Commit doesn't select another's files | M |
| **BC-1 · Telling and waiting** | The other tools, permissions and waiting, with the check of §5.3 first. Rows as plain grey lines | Two real conversations in one folder: one waits for the other's commit and goes on by itself | M |
| **BC-2 · What you see** | The line on the message box, Take Back, the opened rows, the reason in a permission; the guide's article | The journey in the designs, on the built app | S |

BC-0 is worth it alone. If §5.3's check says coding agents can't take the narrower permissions, BC-1 goes with Piopio's
agent and waits for the rest: a wait needs no permission from anyone.

## 8. Tests

With the scripted model and temporary git folders:

- Two conversations in one folder: the second's first edit to a file the first changed is held and names it; the same
  edit again goes through; after the first commits, nothing is held.
- A file changed by a command has its conversation. One you changed by hand has none.
- In a worktree the edit isn't held. Commit's list has another's files apart, also when it changed them after this
  conversation began (today it fails).
- `conversations_now` works on a turn begun by a note, and doesn't quote one that only ran on this Mac.
- `conversation_send` and `conversation_wait` are refused on a turn begun by each kind of note, and in each kind of
  conversation that doesn't have them.
- A message to a busy one is read after its turn; taken back before that, it's never read and wakes nothing.
- From Read only to Full auto, an edit is refused; after you write there, it's allowed. The same from Ask.
- From a conversation that only ran on this Mac to one that doesn't: refused.
- A commit by the other's command wakes once. A checkout, a pull, a commit by a third conversation in the same folder and
  a turn that ends without one don't.
- A waits for B, B for C, C for A: the last is refused.
- A wait met while the engine was stopped goes off when it starts. Deleting the other ends it.
- Side conversations and the coordinator behave as before (`side.test.ts` and the coordinator's, unchanged).

**For the prompt,** two sets of real messages with a list of conversations. For writing: the right one, *ask which*, or
*not a message at all*; writing to the wrong one is the failure that counts. For looking: *look* or *no need*; looking in
every turn is as much a failure as never looking.

## 9. What this doesn't do

- No conversations that talk to each other by themselves, and no rooms (06 §7).
- No other projects, your cloud, chats or agents. Agents have `ask_agent`.
- No "when it commits, tell a third one". Ask the third one to wait.
- No comparing of meaning in the background, and no list of "similar conversations".
- No locks: a file another one is changing can still be changed.
- No telling the first one that a second came after. Whoever arrives second is the one that's told.
- Factories keep their own notice for two jobs with the same files (56 SF23). It could read this record later.

## 10. Questions

| ID | Question | Decided (2026-12-28) |
|---|---|---|
| BCQ1 | Should a message go at once, or wait for your yes? | At once, with Take Back (BC2) |
| BCQ2 | Should the coordinator write to your other conversations too? | Not in this version (BC11) |
