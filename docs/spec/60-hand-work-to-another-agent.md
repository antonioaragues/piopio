# 60 · Hand work to another agent: Claude Code plans, Codex builds, one conversation

Status: HW1–HW12 confirmed by the user 2026-12-21 as proposed. HW-0 built the same day (§11), HW-1 (§12) and HW-2 (§13) on 2026-12-22. It
comes from the user's question about what T3 Code and Orca do that people praise ("they let you orchestrate Codex,
Claude and Antigravity").

It builds on 31 (coding agents; CA7, CA11, CA12, CA14), 17 §3 and 37 (subagents and their live rows), 24 (side
conversations), 05 BP5 and 52 A (worktrees, their Setup and clones) and 39 (the project's network). It changes one line
of 31 CA12, which kept `task` away from coding agents (HW1), and 37 SB7, which kept their tasks as cards.

**The idea in one line:** whichever agent runs the conversation can give a piece of the work to another one, you can
say which with `@codex`, and the result comes back to the same conversation as a live row you can open.

## 1. What T3 Code and Orca do

Read in their docs and source on 2026-12-21; neither was run.

- **T3 Code** gives every agent it runs a `delegate_task` tool over MCP: another provider or model, a separate worktree
  or a linked machine. The child is a thread you can open and write in. The parent is woken when it finishes. `@opus` in
  the prompt picks who gets the work. A child never has more permission than its parent.
- **Orca** gives agents a CLI and a skill that teaches it: runs, tasks with dependencies, attempts, questions that block
  a task, and one `worker_done` per attempt. It's marked experimental.

Neither adds intelligence of its own: the lead agent decides how to split the work. What they add is the way to reach
another vendor's agent, and careful instructions (use your own subagents when the provider is the same; don't poll;
never switch provider unasked).

## 2. What Piopio does today

Checked in the code on 2026-12-21.

| From | To another agent | What's missing |
|---|---|---|
| **Piopio's agent** | `task` with `agent: "claude"` or `"codex"` (`subagents.ts`, `children.ts` `startTask`) | Antigravity; a choice of model; a worktree. It runs in the same folder, and its description says it's for read-only work |
| **Claude Code, Codex, Antigravity** | Nothing. They get `side_start` (31 CA12), which always takes the parent's model (`startSide`), and no `task` | All of it: Claude Code can't give anything to Codex |

What already works and is reused: a child conversation on another agent's runtime, at most three at once with the rest
queued, the live row that opens beside, approvals in the tray, the `[Task]` report that wakes the parent, and worktrees.

### 2.1 Why `task` and not side conversations

A side conversation is for a task **of its own** (24): its instructions say a piece of the work at hand is never one,
and its report is cut at 400 characters because you're meant to go and read it. Handing work to another agent is the
opposite: a piece of *this* work, whose whole answer the parent needs to go on. That's `task`, whose report carries up
to 8,000 characters and which has `task_wait`. Loosening the side conversations' rule would also undo the tuning of when
Piopio offers one (24 §12).

## 3. Decisions (confirmed 2026-12-21)

| ID | Decision |
|---|---|
| **HW1** | **One tool, `task`, in every Build conversation.** Piopio's agent keeps it. Claude Code, Codex and Antigravity get `task`, `task_wait` and `task_stop` through the conversation's way in (31 CA11), **only for agents other than themselves**: for their own model they use their own subagents, as CA12 said. Piopio's agent is one of the choices. Chats don't get it. |
| **HW2** | **Who: an agent, and a model if you want one.** `agent` is `piopio`, `claude`, `codex`, `antigravity` or a custom subagent (as today); `model` is optional and matched by name as a custom subagent's is (`modelNamed`), within that agent. Without it, the one last used with that agent (`taskModel`). The tool lists only agents installed and signed in here. An agent added over ACP (52 AC1) joins the list when that's built. |
| **HW3** | **You choose with `@`.** Typing `@` in Build's composer lists the coding agents beside files and your own agents: `@codex`, `@claude`, `@antigravity`. The message still goes to the agent running the conversation, with a hidden note that you want that piece done by the one you named, as `@Name` does for your agents (`consult.ts`). The conversation's own model doesn't change. The three names are reserved: one of your agents called "Codex" shows in the list with its full name and "your agent", and is brought in by picking it there. |
| **HW4** | **Never unasked.** The lead hands work to another vendor's agent when you name one, or when you ask for something that needs one ("get a second opinion from another model"). It doesn't on its own initiative: it spends another plan, and sends your code to another company. If the agent isn't ready, it says so and never replaces it with another. |
| **HW5** | **Two kinds of work.** `work: "read"` (the default) runs in the conversation's folder, sees uncommitted changes and can't change files: its mode is Read only, whatever the parent's. It's for reviews, second opinions and research. `work: "change"` gets a worktree and a branch of its own, `task/<slug>-<4>`, with the project's Setup and clones (52 A). Two agents never write in the same folder. In a folder without git, `change` is refused with the reason. |
| **HW6** | **A change starts from what you have.** Its worktree starts at the parent's work in progress, uncommitted files included, committed once to a scratch ref as 51 TW2 describes, never to your branch. The same ref serves several children started in one turn. |
| **HW7** | **The changes come back when you say so.** The report names the branch and the files changed. The row shows **Merge** and **Discard**, as a side conversation's does (24 §11). The lead may read the diff and review it, but merges only on your word, in the row or in the message ("have Codex build it and merge it" counts). The merge goes into the parent's checkout and brings only the child's own commits, not the scratch one. With a conflict, nothing changes and the lead is told which files. |
| **HW8** | **Never more than the parent.** The child takes the parent's approval mode or a narrower one, its tools turned off stay off, and the project's trust and network rules apply: a coding agent doesn't start where the project's network is filtered (39). Its approvals go to the tray with its name ("Codex · Allow `pnpm test`?"). |
| **HW9** | **One level.** A child can't hand work on: it gets no `task`. Its own native subagents are its business. |
| **HW10** | **You see who, and on whose bill.** The live row (37 SB2) starts with the agent: "Codex · Build the export". When it ends: time, files changed, and "ChatGPT Plus plan" or the cost if it runs on credits. A child that would spend API credits asks first, as 29 does. One that hits its plan's limit fails with the reset time when there is one, and doesn't move elsewhere. |
| **HW11** | **Stop stops them all.** Stopping the parent's turn while it waits for a child stops the child, as today. Stopping it while children work in the background asks nothing and leaves them, and the rows have their own Stop. *(T3 Code stops them all.)* |
| **HW12** | **The report is another agent's word.** It comes back marked as a report, not as you. The lead checks a change (the diff, the tests) before it says it's done. |

## 4. What you see

**The composer:** `@` shows a group, **Hand work to**, with each agent's glyph, its name and its plan. One that's signed
out is grey with "Sign in…".

**The conversation:**

```
You       Plan the CSV export, have @codex build it, then review what it did.

Claude    Here's the plan: …
          ◐ Codex · Build the CSV export          Running the tests
          ✓ Codex · Build the CSV export          6m 12s · 4 files · ChatGPT Plus plan     Merge  Discard

Claude    Codex's version handles empty files but not quotes inside a field. I asked it to fix that.
          ✓ Codex · Build the CSV export          2m 03s · 5 files                         Merge  Discard

Claude    Both cases pass now. It's ready on task/build-csv-export-3f1a. Merge it?
```

A click opens the child beside, with its transcript and its own composer (37 SB4). The second round is the same child:
the lead writes to it (HW-1 adds `task_send`), so it keeps its context and its branch.

## 5. Engine

- **`task`** (`packages/extensions/src/subagents.ts`): `agent` takes `antigravity`; new `model?` and `work?: "read" |
  "change"`. New `task_send(id, message)`, for a second round. Its description loses "read-only" only for `change` to
  another agent; Piopio's own subagents stay read-only.
- **`ExternalAgent`** (`coding-agents.ts`) covers `claude` and `codex`, each found by its CLI. Antigravity is an ACP
  agent with its own detection (`acp.ts`). One list, used by the tool, the composer and `startTask`, replaces the two.
- **`startTask`** (`children.ts`): resolves agent and model, sets the mode (HW5, HW8), makes the scratch ref and the
  worktree (`create` already takes `workOn` and `startAt`), and records `parent.agent` as today.
- **Coding agents** (`sessions.ts`, the list `sideExtension` is in): add `subagentsExtension` with the agent running the
  conversation left out, and the reminder in §5.1.
- **Merging** (HW7): `finish()` merges into the base branch. A task's branch goes into the parent's folder instead, from
  the scratch commit on (`git rebase --onto`, in the child's worktree).

### 5.1 What the lead is told

Short, in the tool's description and its prompt section, not in every message:

- Use your own subagents for your own model. Use `task` with another agent only when the user names one or asks for one.
- It knows nothing of this conversation: say the goal, the files, the limits and what done looks like. No secrets.
- Don't poll. End your turn, or use `task_wait` if you can't go on.
- For a second round, `task_send` to the same one. For an independent review, start a new one.
- A report isn't proof. Check a change before you call it done. Merge only on the user's word.

### 5.2 Two gaps to close first

Reports to a parent that runs on a coding agent have two holes today, both because the code asks for a `BuildRuntime`:

1. **A quiet report is lost.** After five wakes in a row without you (`WAKE_LIMIT`), a report is added without waking
   the parent. That's `sideNote`, which only Piopio's own runtime has; on a coding agent it's dropped. Side
   conversations started from a coding agent already have this problem, also when you wrote in the side yourself or
   turned waking off.
2. **A collected result wakes it anyway.** `withdrawNote` can't take the note back from a coding agent's queue, so after
   `task_wait` the lead gets a second turn about what it already read.

Also to check: MCP calls have a time limit in each agent, so a long `task_wait` may be cut. If so, it returns "still
working" before that limit, and the `[Task]` report does the rest.

## 6. What this doesn't do

- **No dependency graph, runs or gates.** The Parallel work board (26) covers a big job split in parts. Its helpers
  running on coding agents is a decision of its own.
- **Not the same task to several.** That's 51, which repeats a task and keeps one result. HW6's scratch ref and HW8's
  labeled approvals serve both.
- **Not from Chat, agents or automations.** 31 CA9 keeps personal plans out of unattended runs.
- **No other machine.** Children run where the parent runs; on your server, only if that agent is there.
- **No automatic choice of the best agent.** You say who.

## 7. Phases

| Phase | Scope | Done when | Size |
|---|---|---|---|
| **HW-0 · Ask another** | §5.2's gaps; `task` with `work: "read"` in Claude Code, Codex and Antigravity; Antigravity from Piopio's agent; `model`; the row's name and plan (HW1, HW2, HW4, HW8–HW12) | In a conversation on Claude Code, "ask Codex to review my uncommitted changes" shows a live Codex row and Claude answers with its findings; the same works the other way round and with Antigravity | M |
| **HW-1 · Have another build it** | `work: "change"`, the scratch start, Merge and Discard, `task_send` (HW5–HW7) | §4's conversation, start to finish, on this repository, with uncommitted changes at the start | M |
| **HW-2 · `@codex`** | The composer's group, the note, reserved names (HW3) | `@codex` picked in a conversation on Claude Code starts the task on Codex without more words | S |

HW-0 is useful alone: a second opinion from another vendor is the most common use and touches no files. Each phase ends
with a trial with the real agents, since they change how they report tool calls (31 §10).

## 8. Tests

With the pretend Claude Code and ACP agents (`PIOPIO_FAKE_CLAUDE_CODE`, `PIOPIO_FAKE_ACP`):

- Every agent is offered the others and not itself; a signed-out one isn't offered; Chat has no `task`.
- `read` runs in Read only even when the parent is in Full auto, and a write is refused.
- `change` starts with the parent's uncommitted files, leaves the parent's branch and index untouched, and removes the
  scratch ref at Merge or Discard.
- Merge brings only the child's commits; with a conflict the parent's checkout is as it was.
- A child has no `task`; a parent's tool turned off is off in the child; a filtered network refuses with its reason.
- A quiet report reaches a parent on a coding agent on its next turn; one collected by `task_wait` doesn't wake it.
- Not asked, not used: a replay set, like `side-offers.json`, of ordinary requests where no other agent may be called,
  and of requests that name one, where it must be.

## 9. Open questions

HW-Q1 to HW-Q3 were confirmed 2026-12-21 as proposed, with the decisions.

- **HW-Q1.** Stop on the parent: leave its background children (HW11), or stop them too, as T3 Code does?
- **HW-Q2.** Should `read` allow running the tests? Read only is strict: a reviewer reads but can't run anything. The
  alternative is `change`, whose worktree lets it run them. Proposed: strict, and see in HW-0's trial.
- **HW-Q3.** Is HW4 too strict? The current `task` also allows another agent "when a second opinion helps". Proposed:
  only when you ask, and a setting later if you miss it.
- **HW-Q4.** Each provider's terms on being driven by another vendor's agent, to read before HW-0 ships (31 §8 left the
  same question open for driving their CLIs at all).

## 10. Sources

Read 2026-12-21: T3 Code (pingdotgg/t3code: `docs/user/subagents.md`,
`packages/provider-core/src/server/orchestrationInstructions.ts`, `apps/server/src/mcp/toolkits/orchestrator/tools.ts`);
Orca (stablyai/orca: `docs/site/content/docs/cli/orchestration.mdx`, `skills/orchestration/SKILL.md`). Piopio's code:
`packages/extensions/src/subagents.ts`; `packages/engine/src/sessions/children.ts`, `sessions.ts`, `tools/side.ts`,
`consult.ts` and `coding-agents.ts`.

## 11. HW-0 as built (2026-12-21)

- **One place decides who does a task:** `Children.whoDoes` (agent, model, whether it's another agent than the
  parent's). `credits` asks it before starting, `startTask` when it starts. `ExternalAgent` now has the three agents.
- **The tool for coding agents** is `task` with `foreign`: `agent` is required, there's no `wait`, and its description
  carries §5.1. A coding agent isn't offered itself.
- **A signed-out agent is offered**, unlike HW2 says: only what's installed is checked, which costs nothing when a
  conversation opens. Starting it says how to sign in, so the lead can tell you instead of not knowing that agent.
- **Read only holds on Claude Code too.** Piopio checks every command and edit before it runs (a `PreToolUse` hook) and
  refuses what may change something. Until now Read only was only Claude Code's plan mode, which ran `node -e …` without
  asking and left the rest to the model. In every Read only conversation on Claude Code, not only a child's.
- **A task handed to Claude Code isn't in plan mode:** there it wrote its report to a plan file and answered "the report
  above is final". The same refusals hold, and it's told that only its last message is read.
- **`task` and `task_wait` are always loaded in Claude Code** (`anthropic/alwaysLoad`). It finds other tools by searching,
  and asked for Codex it looked for Codex's command line instead.
- **Commands that only read run in Read only on Codex and Antigravity too,** checked by `readsOnly`, the list Ask
  already uses to skip asking. Antigravity asks even for `git diff`; refused, its review came back empty in the trial.
  This also holds in every Read only conversation on them. Tests, writes and credentials stay refused (HW-Q2).
- **An empty report says so** ("It ended without an answer"), so the lead doesn't wait again for it.
- **Piopio's own subagents from Piopio's agent** keep the parent's mode, as before: HW5's strict mode is for other
  agents.
- **A coding agent's failure was reported as finished.** Its error is a line in the transcript, not an answer, so a
  child that couldn't start came back "finished" and empty. `CodingAgentRuntime.lastEnd` says how the turn ended, for
  tasks and side conversations.
- **§5.2's gaps are closed.** A quiet report is kept with the conversation and goes with the next message; a collected
  one leaves the queue. `task_wait` on a coding agent waits 45 seconds at most. A wait that's stopped, on any agent, no
  longer loses the result.
- **The row** says who and the plan, from the models list; no protocol change. `task`'s details reach the transcript
  beside MCP's text (`keepingDetails`). A task that never started keeps its card, with the reason.
- **The trial, 2026-12-21 and 22, with the real agents:** a review of uncommitted changes in a small repository, handed
  from Claude Code to Codex and to Antigravity, from each of them to Claude Code, and between those two. Each lead told
  what the other found, and the file wasn't touched.
- **The row, seen in the app 2026-12-22:** "Codex · Review uncommitted changes for bugs", with its line while it works
  ("Reading csv.js"), then "done · 29s · ChatGPT Plus plan"; opened beside, the child's conversation in Read only.
- **The lead is told how to ask** (`otherAgentsSection`), not only by the tool. Seeing the app showed three wrong turns:
  Claude Code took `ask_agent` (your own agents) for Codex, Codex ran `claude -p` itself, and Codex offered a side
  conversation. `ask_agent` also points to `task` when it's asked for one of these agents.

## 12. HW-1 as built (2026-12-22)

- **The git side is one file,** `packages/engine/src/task-changes.ts`: where the worktree starts, what it changed, and
  bringing it in. `Children` decides when; `Sessions.finish` merges or discards, for the row and for the lead.
- **No scratch ref (HW6).** The parent's work in progress is a commit the task's branch starts from, so the branch keeps
  it and removing the branch removes it. Your branch, index and files aren't touched.
- **Piopio commits the task's work,** at the end of each turn: the agents' sandboxes can't write in the repository's
  `.git`. The agent is told not to commit.
- **Merge makes one commit** on the parent's current branch, with the task's title, whatever the number of rounds.
- **Where you have uncommitted changes in the same files,** the task's are merged into the files and left uncommitted:
  a commit would have taken your unfinished work with it. A repository with no commit yet works the same way.
- **Nothing the agent writes chooses what Piopio's git runs** while its work is committed and merged: hooks are off, and
  the worktree's git folder is the one noted when it was made. The test caught `git add` running a hook.
- **`task_merge` is the lead's Merge,** only on your word; there's no tool to discard. In Ask it asks you first, and in
  Read only it's refused. A conversation in Read only or planning can't hand over changes either.
- **Setup runs before the agent starts,** for every agent, and the row says so. If it fails, the agent is told why.
- **After Merge or Discard** the task's conversation stays, in Read only: its folder is now the project's.
- **The row says "needs your approval",** in amber, and `task_wait` tells the lead. Before, both said it was working; in
  the first trial two agents waited five minutes for an answer to `ls`.
- **A message sent while it works doesn't report early.** The end of the turn before it came back as the result, so the
  lead believed it had been ignored and sent it again.
- **The trial, 2026-12-22, with the real agents:** on clones of this repository with an uncommitted change, one file
  built, checked by the lead, corrected in a second round and merged when told: Claude Code to Codex and to Antigravity,
  Codex to Claude Code, Antigravity to Codex. Each left one commit, and the uncommitted change as it was. The row was
  seen in the app: "done · 59s · 1 file · ChatGPT Plus plan", Discard and Merge. Not tried there: clicking them.
- **Piopio's own agent gets `task_send` and `task_merge` once it has started a task,** not before, as with the side
  conversations' tools. With that and shorter wording, a Build request's fixed part is back under its 41,000 characters
  (40,975 on this Mac); HW-0's text had pushed it to 41,097.

## 13. HW-2 as built (2026-12-22)

- **The menu:** typing `@` in Build's composer shows **Hand work to** first, then your agents, files and conversations,
  each under its name. It lists the agents installed here except the one running the conversation, each with its plan. A
  signed-out one is grey, last, and picking it opens Settings › Models. A task's own conversation has no group (HW9).
- **What's written is `@codex`,** plain text, so typing it works the same without the menu: on Home in a project, or on
  the phone.
- **The note** (`handNote` in `consult.ts`) says whose work it is and how to hand it over, and that a mention that asks
  nothing needs nothing. You don't see it. It goes with the message (`SubmitOptions.note`).
- **Only your own words count.** The note is made where the app sends your message (`sessions.submit`). A report, a pull
  request's comment ("@codex review" is common there) or another program doesn't make one, and neither does what you
  quote: a code block, a line that starts with `>`, or a name in backticks.
- **Your agents reach a coding agent the same way.** `@Rita` had no note on Claude Code, Codex or Antigravity: only
  Piopio's own agent got it.
- **Reserved names:** in Build, one of your agents called Codex is written `@agent:Codex`, which the menu does. In a chat
  `@Codex` is still yours.
- **One not installed** is said so, and its part isn't given to another.
- **Sent while Piopio's own agent works,** a message goes without the note: pi would run it as a turn of its own. The
  words still name who. On a coding agent the note waits with its message.
- **At its plan's limit, Codex says so as an answer and then fails with "Internal error".** The lead only heard the
  second, and tried twice. Now it hears the limit and when it resets (HW10).
- **The trial, 2026-12-22, with the real agents:** a bare "@… is there a bug in csv.js?" or "@… add a parseRow export"
  started one task on the one named, reading or changing as asked, in both directions between Claude Code and
  Antigravity. "Who is @codex?" started nothing. From both to Codex the task started, but Codex was at its plan's limit,
  so its answer, and Codex as the lead, weren't seen. The menu was seen in the app; picking a row there wasn't tried.
- **Codex, the same day, once its limit had reset:** Claude Code to Codex and Codex to Claude Code, the same question and
  change. All four started one task, on the agent named, with the right kind of work, and the lead reported it. Each
  change stayed on its own branch.
- **Piopio's own agent as the lead, the same day, on Claude Haiku 5.5:** `@codex` read, `@claude` changed on its own branch,
  and "who is @codex?" started nothing. Three of three, for one cent in all.
