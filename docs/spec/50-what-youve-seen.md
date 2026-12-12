# 50 · What you've seen: a map of your code, and catching up

Status: draft 2026-12-12, from a conversation with the user about what Piopio could do that nobody else does
(research/competitors-2026-12.md, kept local, and the "out of the box" ideas that followed); the decisions in §2
are proposed, none confirmed; not built. It builds on 05 (checkpoints CK1–CK3, the Changes panel, the file viewer) and
on 49 (Viewed, RL7). It changes none of their decisions.

**The idea in one line:** Piopio keeps track of which parts of a project an agent wrote and which you have actually
seen since (read in a review, edited, commented on, walked through), shows the project as a map of what changed
without you, and offers short walkthroughs that bring you up to date, so you stay the person who understands your own
code.

## 1. Why

When agents write most of a project, you stop knowing it. Nothing breaks on the day it happens. It shows weeks later,
when a bug sits in code you approved but never read, when you can't say how sync works any more, or when an agent's
explanation is the only one there is. Call it **comprehension debt**: like technical debt, it grows quietly and you
pay for it later.

Every tool in the field measures throughput: PRs merged, agents running, tasks done. T3 Code reports "10x more merged
PRs". Orca tracks, line by line, whether an AI or a person **wrote** code. Nobody tracks whether **you have seen** it.
That is the question that matters to the person who will be woken up when it breaks.

**Why this is Piopio's to do.** Piopio sees both sides. It checkpoints every turn of every agent (its own, Claude
Code, Codex, Antigravity), so it knows which lines each turn wrote. It draws the diff, the review (49) and the file
viewer, so it knows what you looked at. It all stays on the Mac. A control plane that only relays an agent's events,
or an IDE that only sees your cursor, has half of it.

## 2. Decisions (proposed 2026-12-12, to confirm)

| ID | Decision |
|---|---|
| WS1 | **"Seen", never "understood".** Piopio can't know what you understand. It records evidence that you saw something, and says so in those words. No score of you, no streaks, no history of a percentage, nothing that grades you. |
| WS2 | **Who wrote each line**, per project, from the checkpoints. Each agent turn's diff (the checkpoint before it, and the next one) is attributed to that conversation and its runtime. Lines that change between turns and that no turn wrote are **yours**. Lines that were there when tracking started are **from before** and count as neither. Commits from outside Piopio are read as they arrive: their lines are **outside Piopio** (another tool or a person; Piopio can't tell). |
| WS3 | **What counts as seen**, strongest first: you wrote or edited the lines; you commented on them (05 BR3) or fixed or dismissed a finding on them (49); you marked their hunk **Viewed** (49 RL7); you went through them in a walkthrough (WS6); the file was open in the file viewer with those lines on screen for at least 10 seconds. Approving a turn, merging a PR or scrolling a transcript past a diff isn't evidence. |
| WS4 | **Seen goes stale by change, not by time.** Lines you saw stay seen until they change. When an agent changes them, they're **changed since you saw them**. No decay by age: it would be a guess. |
| WS5 | **The map.** The project page gets a **Your code** view: the project's folders and files, each with a bar split into *yours*, *seen*, *changed since you saw it*, *never seen* and *from before* or *outside Piopio* (grey). One line on top: "Agents changed 3,400 lines in the last 30 days; you've seen 2,100. Most of the rest is in `packages/engine/src/sessions`." Under it, **Catch up**: at most five areas, ordered by unseen lines weighted by how central they are (how many files import them, how often they change, and whether 49's risk reasons apply: sign-in, data, money). |
| WS6 | **Catch me up.** From an area on the map, a file, or a folder: a walkthrough of what changed since you last saw it. A short, Read-only conversation (on the Quick role, 28, about $0.05) builds it as **steps**: each a range of lines and two or three sentences, in reading order (where it starts, then what it calls), with why it changed and a link to the conversation that changed it. It opens in the right column beside the file viewer, which jumps to each step. It ends with one optional question to check yourself; answering is evidence (WS3), getting it wrong is just a cue to look again, and the answer is never kept as a grade. "About 4 minutes" up front, counted from the lines. |
| WS7 | **Reminders at two moments, at most once a day per area.** (a) When you ask an agent to change an area you've mostly not seen, a line under the composer: "You haven't seen most of `sessions/` since 12 changes · Catch up first (4 min) ×". (b) In the review brief (49 RL6), Look here ranks unseen central code higher, and Create PR says "This changes 340 lines you haven't seen elsewhere in the PR". Nowhere else, and × turns an area's reminders off. |
| WS8 | **A weekly note, if you want it.** An automation template (27), off by default: Monday at 09:00, "This week agents changed 2,100 lines in 4 areas of piopio; one of them is central and you haven't seen it", with Catch me up. A quiet result when everything changed was seen. |
| WS9 | **Yours, on this Mac.** The index never leaves the Mac: not in the cloud, not in backups unless you include Piopio's data folder, not in exports, not served to outside agents (41). Agents don't see it in v1 (§9 asks whether they should). |
| WS10 | **Any project folder, code first.** Every project with a folder, in Build or Chat. Text files count; generated files, lockfiles, `.gitignore`d paths and files over 1 MB don't. A thesis an agent helped write gets the same map ("you haven't read chapter 3 since it was rewritten"); the first trials are on code. |
| WS11 | **No model for the map.** Attribution, seen and stale are plain code over diffs. Only walkthroughs (WS6) and the weekly note (WS8) call a model, each with a budget, in the ledger as their own kind (`catch_up`, 34). |

## 3. The model

```
<home>/seen/<project hash>.sqlite      one per project (WS9)

spans    (file, start, end, author: "agent" | "you" | "before" | "outside", conversation?, runtime?, at)
seen     (file, start, end, how: "wrote" | "edited" | "commented" | "finding" | "viewed" | "walkthrough" | "read",
          at, spanAt)                  spanAt: the span's `at` when seen; a newer span over the lines makes it stale
areas    (path, lines, central, unseen, changedSinceSeen)   cached, rebuilt after each checkpoint
```

**Keeping line ranges right across edits.** At each checkpoint (CK1), for each changed file, the engine reads the diff
with no context (`git diff -U0` between the two checkpoint commits in the shadow repository) and maps every stored
range through its hunks: ranges above a hunk stay, ranges below shift, ranges inside it are cut, and the hunk's new
lines become a new span with the turn's author. Renames follow git's rename detection. A file deleted takes its spans
and seen ranges with it. This is the one algorithm the spec depends on; it's tested on its own (§7).

**Coding agents** are attributed the same way, since Piopio checkpoints around their turns (31 CA2). Several turns
between two checkpoints are one span with the first turn's conversation.

**Where "read" comes from.** The file viewer reports the visible line range when it changes and when it closes; the
engine keeps a range once it has been on screen for 10 seconds (WS3). The Changes panel reports Viewed (49 RL7) and
the diff's comments. Walkthroughs report each step you reached.

## 4. What you see

**Project page › Your code** (WS5):

```
Your code · piopio                       last 30 days ▾
Agents changed 3,400 lines; you've seen 2,100.
Most of the rest is in packages/engine/src/sessions.

Catch up
  packages/engine/src/sessions     880 lines not seen · central · Catch me up (5 min)
  apps/mac/App/Piopio/Review…      310 lines changed since you saw them · Catch me up (2 min)
  …

packages/                  ███████▓▓▓▒▒░░░░  (yours · seen · changed · never seen · before/outside)
  engine/src/              ██████▓▓▒▒▒▒░░░░
    sessions.ts            ███▓▒▒▒▒▒▒▒▒░░░░  1,960 lines · 4 conversations this month
  …
```

Each row opens the file in the viewer with its lines tinted the same way, and a margin note on unseen spans: "Written
by Claude Code in 'Fix export' · 3 Dec". Colors follow Piopio's tokens; the map is a list with bars, not a treemap,
so it stays readable at any size.

**A walkthrough** (WS6), in the right column: "Catch up · sessions · 5 steps · about 5 min", the steps with their
lines and sentences, Next and Back, the file viewer following. The last step's question, with Skip.

**The composer's line** (WS7a) and **the brief's ranking** (WS7b, 49 RL6).

**Project settings › Your code** (the project's sheet, 45): on or off (on by default for code repositories), what
counts as seen (the 10-second read on or off), and Forget this project's history.

## 5. Engine
- `seen.ts`: the index (§3), the range mapping, `seen.record` (from the app: viewer ranges, Viewed, walkthrough
  steps), `seen.map` (a project's areas and files for a period), `seen.file` (a file's spans and seen state, for the
  viewer's tint).
- Hooked into `CheckpointStore.snapshot`: after a snapshot, the diff from the previous one updates spans, in the
  checkpoint's own queue, so it never runs twice at once on a folder. A project with more than 20,000 changed lines in
  one checkpoint (a big merge, a vendor drop) records one *outside* span per file and moves on.
- `catchUp(area)`: starts a Read-only conversation with the area's unseen spans as its first message (file, lines,
  the conversations that wrote them and those conversations' titles and last summaries) and a `report_walkthrough`
  tool (steps: file, lines, text; a question). It never asks and has no write tools.
- **Centrality** (WS5): how many project files import the area (a word search for its paths and module names, no
  language server), plus its changes in the last 30 days. Good enough to rank five areas; not a dependency graph.

## 6. What this doesn't do
- **No knowledge tracking.** It doesn't model what you know, test you, or remember your answers (WS1, WS6).
- **No team view.** It's about you and your agents (X7–X8). Other people's commits are *outside Piopio*.
- **No editor.** The map opens files in Piopio's viewer or your editor (BR4); it adds no editing.
- **No blame on GitHub.** It doesn't write notes or trailers into your repository; everything stays in Piopio's data
  folder.

## 7. Phases

| Phase | Scope | Done when | Size |
|---|---|---|---|
| **WS-0 · Who wrote what** | `seen.ts`'s index and range mapping on checkpoints; WS2's attribution; no UI | On this repository, a week of sessions leaves spans that match `git blame` for the commits Piopio made, line for line, with each span's conversation | M |
| **WS-1 · Seen and the map** | WS3's evidence (edits, comments, findings, Viewed from 49 RL7, the viewer's 10 seconds); Your code on the project page; the viewer's tint and margin notes | After reviewing one of two agent changes with Viewed, the map shows the other as never seen and the first as seen; a later agent edit to the first shows as changed since you saw it | M |
| **WS-2 · Catch me up** | `catchUp`, `report_walkthrough`, the walkthrough in the right column, Catch up's ranking | A walkthrough of an area an agent rewrote names every changed function in reading order with links to the conversations, in under 5 minutes, for under $0.05 | M |
| **WS-3 · At the right moments** | The composer line; the brief's ranking and Create PR's line (with 49 RL-2); the weekly note template | Asking an agent to change a mostly unseen area shows the line once that day; × silences it for that area | S |
| **WS-4 · Beyond code** | Documents in non-code projects, after WS-1's trial | A project folder with an agent-written chapter shows it as never seen until you read it | S |

**Order:** WS-0 first (everything stands on the index), then WS-1. WS-2 and 49's RL-2 can go together: the brief and
the walkthrough share the right column and "Look here" steps. WS-3 last. Each phase ends with a real-use trial on this
repository.

## 8. Tests
- Range mapping: insertions above, below and inside a range; a range split by a hunk; a rename; a file deleted and
  re-added; a CRLF file; a 20,000-line checkpoint falls back to per-file spans.
- Attribution: a turn's lines get its conversation; a hand edit between turns is *yours*; a commit made outside Piopio
  is *outside*; coding-agent turns attributed through their checkpoints.
- Seen: each kind recorded with the span it saw; an agent edit after it makes it stale; the viewer's range counts only
  after 10 seconds on screen.
- Privacy: the index isn't in exports, the cloud or outside agents' tools (41's catalog doesn't list it).
- Walkthroughs: Read only (a scripted model that tries to write is refused); the budget stops it.

## 9. Open questions
- **Should agents see it?** A one-line hint in the turn context (38) like "the user hasn't seen most of
  `sessions/`; explain changes there in more detail" could make agents explain more where you're least familiar. It's
  useful, but it's also the index leaving its drawer. Not in v1 (WS9); decide after WS-1.
- **Edits made outside Piopio by you** (in Xcode, say) look the same as another tool's. Count them as *yours* by
  default (most edits outside Piopio are yours), or keep them *outside* until you say so?
- **The 10-second read:** is reading in the viewer real evidence, or noise? WS-1's trial can tell by comparing it with
  Viewed.
- **Where Your code lives:** the project page, or a column of the Overview's Activity (34 §7), which already shows
  "what got done"?

## Sources
- research/competitors-2026-12.md (kept local): Orca's line-level AI-vs-human attribution; T3 Code's merged-PR
  numbers; the reviews of Orca on review load.
- 05 CK1–CK3 (checkpoints), BR2–BR4 (Changes, comments, the viewer); 49 RL6–RL7 (the brief, Viewed).
