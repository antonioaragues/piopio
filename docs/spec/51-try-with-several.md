# 51 · Try with several: one task, two or three attempts, and help choosing

Status: draft 2026-12-12, from a conversation with the user ("how would trying with several work?", after
research/competitors-2026-12.md §3.6, kept local); the decisions in §2 are proposed, none confirmed; not built. It
builds on 05 (worktrees BP5, checkpoints, Diagnostics), 24 (a worktree that starts at work in progress, SD4), 31
(coding agents in the picker), 37 (live rows), 49 (the reviewer and the brief) and on project scripts (research
§3.1, not specified yet). It changes none of their decisions.

**The idea in one line:** the same task goes to two or three agents or models at once, each in its own worktree from
the same starting point; when they're done, Piopio shows them side by side with what each one proved, a reviewer that
doesn't know who wrote what says which is better and why, and you keep one, or keep one and bring in the best parts
of the others.

## 1. Why

- **Models differ by task, and you can't tell in advance.** On one bug Codex finds the cause and Claude Code patches
  the symptom; on the next it's the other way round. Today you find out by trying one, being unhappy, and starting over.
- **Everyone in the field has some version of it** (T3 Code: shift-click several models, one worktree each; Orca and
  Emdash: best-of-N; Paradev: "race agents"). It's table stakes for a tool that drives several coding agents.
- **Everyone leaves the hard part to you.** They give you three diffs. Comparing three diffs is three times the review,
  which is the bottleneck 49 is about. Piopio's version is worth building only if it makes choosing cheaper than
  reviewing one.
- **Not `/parallel`.** 32's `/parallel` *splits* a task into parts on the Parallel work board. This *repeats* a task
  and keeps one result.

What exists: worktrees per conversation (05 BP5, `Sessions.create` with `startAt`, 24 SD4), coding agents as picker
rows (31 CA1), live rows that open beside (37 SB2–SB4), Review by an agent (05 RV1–RV4) and its brief (49 RL6), the
project's check (05 Diagnostics), the ledger (34).

## 2. Decisions (proposed 2026-12-12, to confirm)

| ID | Decision |
|---|---|
| TW1 | **Two ways in.** (a) **Before:** in the model picker, ⌘-click selects up to three rows (models or coding agents, 31 CA1); the chip reads "3 attempts" with the names in its hint, and the line under the composer says what it will use ("3 worktrees · about $0.60 · Claude and Codex plans"). (b) **After:** when a Build conversation's task is done and you aren't happy, its ⋯ menu and the turn's footer offer **Try with another…**, which starts an attempt from the same starting point and the same first message, and turns the conversation into the first attempt of a group. Most of the time you pay for several only when one wasn't enough. |
| TW2 | **The same start for every attempt.** Each attempt gets a worktree of its own (BP5) that starts at the same point: the base branch's tip, or, when the project has uncommitted changes, a commit of them made once in a scratch ref (the way SD4 commits work in progress) that every attempt starts at (`startAt`). Each gets the same first message and attachments, the same approval mode, and the project's setup script and its own port (research §3.1). The attempt added after (TW1b) starts from the first attempt's starting checkpoint, never from its result. |
| TW3 | **Dependencies aren't copied three times.** When a worktree is made, the folders the project lists as heavy (`node_modules`, `.build`, `Pods`, `.venv`…; the setup script's list, or these defaults) are copied from the main checkout with APFS clones (`cp -c`, copy-on-write), so a second and third worktree cost almost no disk until something changes. Where the volume isn't APFS, they're left to the setup script. |
| TW4 | **One group, one row per attempt.** The attempts are conversations of their own, grouped in the sidebar under one parent row ("Fix export · 3 attempts") that shows the group's state. Inside the group's page, each attempt is a live row (37 SB2): a ring while it works, then files changed, the check's result, time and cost. A click opens the attempt beside, with its own composer. |
| TW5 | **Questions once.** Approvals and questions go to the tray labeled by attempt ("Codex · Allow `pnpm test`?"). When two attempts ask the same question, the card offers **Answer all** (same text, same choice). An attempt waiting for you doesn't hold the others. |
| TW6 | **Two ways to finish.** *Compare* (default): wait for every attempt, then compare. *First that passes*: the first attempt whose turn ends with the project's check and tests passing wins, and the others are stopped (their work is kept until you discard the group). The chip's hint says which. |
| TW7 | **The comparison proves things, then judges.** When the attempts are done, the group's page becomes **Compare**: a column per attempt with its two-line summary, lines and files changed, the check and the tests (each with its output, as 49 RL6's Already checked: only what a command showed), time and cost, and, for a project with a preview (22 §6), a screenshot of the same page in each. Then the **verdict**: a reviewer (49, with your bar) reads all the diffs and says which is better and why, in at most five sentences, and what each of the others does better, if anything. |
| TW8 | **The judge doesn't know who wrote what.** The reviewer gets the attempts as A, B and C in a random order, with model names, agent names, branch names and the agents' own notes stripped from the diffs and summaries. It runs on a model that isn't one of the attempts' when you have one (else on the review model, 28 AM2), and the card says which model judged. This keeps a model from preferring its own work. |
| TW9 | **Keep one, or combine.** *Keep A*: A becomes an ordinary conversation (its row leaves the group, the group folds into a line in its transcript, "Chosen over 2 other attempts · Compare"); the other attempts' worktrees and branches are removed after one confirmation, and their transcripts stay readable for 7 days. *Combine*: you tick what to bring from the others (the verdict suggests it: "B's tests", "C's handling of empty files"), and A gets one message with those parts, their diffs attached, to bring them in. Nothing merges by itself. |
| TW10 | **Limits.** At most three attempts. Each has the budget of an ordinary conversation, and the line under the composer adds them up before you start. Any attempt that would spend API credits rather than plan usage asks first, as 29 asks before spending. An attempt that hits its plan's limit stops and is marked so; the others go on. |
| TW11 | **What you chose is remembered.** Each choice is recorded with the project, the task's title and the attempts' models and agents (a `piopio.choice` entry and a ledger row). Overview shows wins per model per project ("piopio · Codex 7 of 10 · Claude Code 3 of 10"). The picker may say it in its hint. Nothing picks for you: Auto model (28) can read it later, by a decision of its own. |
| TW12 | **Build only, with a repository.** Attempts need worktrees, so they need git. A chat, a folder without git and Read only don't offer it. An outside agent (41) can't start attempts in v1. |

## 3. The model

```
catalog   group     { id, project, title, mode: "compare" | "first_pass", start: commit, attempts: ref[],
                      status: "running" | "comparing" | "chosen" | "discarded", chosen?: ref, at }
          entry     + group?: id; attempt?: "A" | "B" | "C"

protocol  GroupInfo { …group, compare?: { columns: { attempt, summary, files, added, removed,
                                                      checks: { what, passed, evidence: ref }[], usd, ms,
                                                      screenshot? }[],
                                           verdict?: { winner, why, borrow: { from, what }[], judge: ModelRef } } }

entries   piopio.choice { group, chosen, others, models, at }       in the chosen attempt's log
```

The starting commit lives in a scratch ref (`refs/piopio/start/<group>`) in the project's repository, removed with the
group. Attempts' branches are `try/<slug>-<a|b|c>`.

## 4. What you see

**The picker:** ⌘-click adds a row; a counter "2 of 3" at the bottom; the chip shows the first name and "+2".

**The sidebar:** "Fix export · 3 attempts" with a ring while any runs, and **Ready to compare** when all are done.

**The group's page:**

```
Fix export · 3 attempts · Compare                                     Discard all
          A                       B                       C
          Opus · Claude Code      Codex                   Sonnet · Piopio
          Fixes the CSV writer;   Rewrites export as a    Patches the caller;
          adds a test.            stream; 3 tests.        no test.
Files     3 · +48 −12            7 · +210 −95            1 · +6 −2
Check     ✓ pnpm check            ✓ pnpm check            ✓ pnpm check
Tests     ✓ 214 passed            ✓ 217 passed            — not run
Cost      $0.21 · 4 min           plan · 6 min            $0.09 · 2 min
          Keep A                  Keep B                  Keep C

Verdict (judged by Gemini 3 Pro, blind)
A is the one to keep: it fixes the cause in the writer and its test covers the empty
file. B is correct too but changes far more than the bug needs. C hides the symptom.
Worth bringing in: B's test for files over 10 MB.      Combine…
```

**The chosen conversation:** one line at the top of the transcript, "Chosen over 2 other attempts · Compare", that
reopens the comparison while the others' transcripts are kept.

**Overview › Spend › By what:** attempts are counted as their own kind ("Tries: $1.40 this month, 6 groups").

## 5. Engine
- `sessions.tryWith(ref?, models[], mode)`: makes the group, the starting commit (TW2), the worktrees with clones
  (TW3), runs the setup script in each, and starts the attempts with the same first message. With `ref`, the
  conversation becomes attempt A and one or two more start from its starting checkpoint.
- The group's state follows its attempts' (`entry.group`); *First that passes* listens for a turn end with the check
  and tests passing (the session's Diagnostics result and the last test command's exit code in its timeline) and stops
  the others.
- `groups.compare(id)`: builds the columns from each attempt's diff against the start, its timeline (checks and
  tests with their tool calls as evidence) and the ledger; takes the screenshots through the preview (22 §6); then
  starts the judge.
- **The judge:** a Read-only review session (05 RV2) with a third tool beside `report_findings`, `report_verdict
  (winner, why, borrow[])`. Its first message has the attempts' diffs and summaries, anonymized (TW8): model and agent
  names, branch names and paths under the worktrees folder replaced, the agents' own messages left out.
- `groups.keep(id, attempt, borrow?)`, `groups.discard(id)`: TW9.
- Answer all (TW5): the tray groups requests from one group's attempts whose tool and arguments match.

## 6. What this doesn't do
- **No merging attempts by itself.** Combine sends a message; the chosen agent does the work, and you see it.
- **No more than three.** Beyond three, the cost and the review grow faster than the chance of a better answer.
- **No voting between models.** One judge, blind, with reasons you can check against the columns. (Debate, two models
  arguing until they agree, was tried and removed; 16.)
- **No automatic model choice.** TW11 records, Overview shows; the choice stays yours.

## 7. Phases

| Phase | Scope | Done when | Size |
|---|---|---|---|
| **TW-0 · Before it** | Project scripts and ports per worktree (research §3.1, its own spec); APFS clones for heavy folders (TW3) | Three worktrees of this repository each run `pnpm test` without installing, and use under 50 MB more disk than one | S |
| **TW-1 · Attempts** | The picker's multi-select; the group, the same start, the rows (TW1a, TW2, TW4, TW5); Keep and Discard all (TW9 without Combine) | A task sent to Claude Code and Codex runs in two worktrees from the same uncommitted state; keeping one removes the other's worktree and branch | M |
| **TW-2 · Compare and verdict** | The Compare page with evidence (TW7); the blind judge (TW8); Combine | On a planted bug where one attempt fixes the cause and the other the symptom, the judge picks the right one, with the names hidden, and says why | M |
| **TW-3 · After, and the record** | Try with another… (TW1b); *First that passes* (TW6); the record and Overview (TW11) | Trying with another after an unhappy result starts from the same checkpoint, and the choice shows in Overview | S |

**Order:** TW-0 first; it's also worth building for its own sake (every worktree needs it). TW-2 needs 49's RL-2 (the
brief and `report_brief`), so 49 RL-2 comes before it. Each phase ends with a real-model trial on this repository.

## 8. Tests
- Same start: attempts start at the same commit, with uncommitted changes included; the after-attempt starts from the
  first attempt's start, not its result.
- Clones: heavy folders are clones on APFS (same content, almost no extra blocks); a non-APFS volume falls back.
- First that passes: the first attempt with passing checks wins; a passing check without tests run doesn't count when
  the project has tests.
- Blind judge: the judge's prompt contains no model, agent or branch name (a test scans it); swapping the order of the
  attempts doesn't change the winner on a scripted case.
- Discard: worktrees, branches and the scratch ref are removed; transcripts stay for 7 days.
- Limits: an attempt on API credits asks first; one hitting a plan limit stops alone.

## 9. Open questions
- **The judge's model when every model you have is in the attempts.** Judge on one of them anyway (the review model),
  or ask you to pick? The card always says which model judged.
- **The same model twice.** Is "Opus twice" worth offering (models vary from one run to the next), or only different
  models and agents?
- **The same model, different ways.** Variations of how rather than who: with a plan first, with tests first. Useful,
  or a second feature?
- **Should the verdict see your bar's history** (49 RL10) to weight what you care about, or only the rules as written?

## Sources
- research/competitors-2026-12.md (kept local): T3 Code's multi-model fan-out, Orca's and Emdash's best-of-N,
  Paradev's "race agents", Orca's disk use per worktree.
- 05 BP5 and RV1–RV4, 24 SD4, 28 AM2, 29, 31 CA1, 37 SB2–SB4, 49 RL6.
