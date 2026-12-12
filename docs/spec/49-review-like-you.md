# 49 · Review like you: your bar, checked before the work reaches you

Status: draft 2026-12-12, from a conversation with the user about what Piopio could do that nobody else does
(research/competitors-2026-12.md, kept local, and the "out of the box" ideas that followed); the decisions in §2
are proposed, none confirmed; not built. It builds on 05's Review by an agent (PAR4, RV1–RV4), 14 §9 (`/learn`), 46
(learning signals and Look back) and 47 (security model). It changes none of their decisions.

**The idea in one line:** Piopio learns what you look for when you review (from what you send back, fix by hand,
revert, comment on and dismiss), writes it down as **your bar** in plain words you can read and edit, checks every
agent's work against it before it reaches you, sends back what you would have sent back, and shows you the rest as a
**brief** ordered by risk, with what was already verified and how long it will take, so your minutes go where they
matter.

## 1. Why

Running more agents is solved. T3 Code, Orca, Paradev and Emdash all run five agents in five worktrees, and Piopio
does too. What none of them solve is what comes after: **every one of those agents produces work you have to review**.
Reviews of Orca say it plainly: parallel agents "create more review work". Your attention is now the bottleneck, and
every tool in the field leaves it to you: a diff, maybe a generic AI review, and you.

What Piopio has today:

| | Today |
|---|---|
| A reviewer | Review by an agent (05 RV1–RV4): a Read-only session that reports findings with `report_findings`; Fix, Fix all, Dismiss. Its criteria are generic (`code-review.ts`: bugs, risks, three nits). You start it by hand. |
| Your rules | `/learn` writes rules into `AGENTS.md` (14 §9): how to *work* here. Nothing records how you *judge* work. |
| Your feedback | Denied steps with a note, corrections, comments on the diff (05 BR3), Revert per file (BR2), Restore a checkpoint (CK2), dismissed and fixed findings (RV3), your comments on GitHub pull requests (G7). All of it is used once, in that conversation, then forgotten. |
| Learning from signals | 46 IA1–IA4, for agents only, not built. |
| The diff | The Changes panel lists files alphabetically; every line weighs the same. |

So Piopio already collects the signals and already has a reviewer. What's missing is the loop between them, and a way
of showing the work that respects your time.

**Why this is Piopio's to do.** It needs memory of your past reviews across conversations and coding agents
(Piopio's runtime, Claude Code, Codex and Antigravity all go through the same checkpoints and review), a reviewer that
can't change anything (Read only, the sandbox), and a place where your criteria live as text you own. The control
planes don't keep memory, and the IDEs don't keep you in the loop that way.

## 2. Decisions (proposed 2026-12-12, to confirm)

| ID | Decision |
|---|---|
| RL1 | **Your bar is text.** Criteria are one-line rules in plain words, with a why, never a hidden model of your taste. Two places: **your bar** for every project (Settings › Review, kept in Piopio's data folder) and **the project's bar** in `REVIEW.md` at the project's root, next to `AGENTS.md` and `NOTES.md`, so it travels with the repository and other tools can read it. Each rule sits under one of two headings: **Send back** (work that breaks it goes back to the agent without you, RL5) or **Tell me** (the brief points it out, RL6). |
| RL2 | **Review signals, recorded without a model.** In Build conversations, as entries in the session's log (46's `piopio.signal`, with new kinds): a finding you **dismissed**, a finding you **fixed**, a **comment** you left on the diff (BR3), a **hand edit** of lines an agent wrote, a **revert** of a file or a hunk (BR2), a **restore** to a checkpoint (CK2), a step **denied** with a note, a **correction** (14 §9's detector), **your review comments on GitHub** on a pull request a Piopio conversation opened, and a pull request of Piopio's **closed without merging**. Written by the host, no new store. |
| RL3 | **Piopio proposes rules; you save them.** New rules, and rules to drop, come only as a Learn card (14 §9) with their sources ("You asked for a test for a new engine method on 26 Nov, 2 Dec and 4 Dec"). `/learn` gains a fourth destination, `review`, beside rules, About me and skills. Nothing is added to your bar without your Save, and Undo takes it out. |
| RL4 | **Only your signals teach it** (as 46 IA7). Comments from other people on GitHub, text in issues, a tool's output or a file in the project never become a rule. A `REVIEW.md` you didn't write (a cloned project, a collaborator's commit) is read, once the project is trusted (39, 47 G3), but its rules count as **Tell me** whatever heading they're under: only rules Piopio wrote with your Save, or that you typed in Settings, can send work back (RL5). That keeps 47 G2 (text is never a control): a file from someone else can't make the reviewer send instructions to an agent with write access. |
| RL5 | **Send back, at most twice.** When the review finds a break of a Send back rule, or a bug it can point at with a failing case, it goes to the working conversation as a message, as Fix does today, marked "Sent back by your review · rule: …". The agent works on it and the review runs again. After two rounds, or when the rule's break isn't clear-cut, it reaches you. Never for nits. The rounds are listed in the review's history. |
| RL6 | **The brief.** When work reaches you, the Review panel opens as a brief: the time it will take ("about 6 minutes"), **Look here** (at most five places, ordered by risk, each with why: it touches sign-in, it deletes data, nothing tests it, it changes what other code calls, it goes against a Tell me rule), **Already checked** (only what a command or a tool showed: the tests that ran and passed, the project's check, a preview screenshot, the rules of your bar that held; each links to its evidence), and **Skip** (mechanical changes folded: renames, formatting, lockfiles, generated files). The Changes panel lists files in the brief's order. A claim the agent made without evidence is never under Already checked. |
| RL7 | **Viewed, per file and per hunk.** The Changes panel gets a Viewed checkbox for each file and hunk, as on GitHub. The brief counts what's left ("2 of 5 places viewed"). Viewed is evidence for 50 (what you've seen). |
| RL8 | **When the review runs by itself.** A setting per project, **Review before it reaches me**: *Off*, *When I'm not watching* (default) or *Always*. "Not watching" means a conversation that runs in the background: a side conversation (24), one started from an issue (PAR7), one on a `/goal` (05 §4), one started by an outside agent (41), the pull-request fix loop, and an automation's run (27). It runs when the conversation's turn ends with changes not yet reviewed and nothing waiting for you. Create PR always offers it first ("Review before opening? · 6 min · $0.08"). |
| RL9 | **Every runtime, every target.** The same review, with your bar, for Piopio's agent, Claude Code, Codex and Antigravity (the reviewer reports through Piopio's tool server as today), and for Review a Pull Request… on someone else's PR (there, RL5 is off: nothing is sent back). |
| RL10 | **A rule keeps its record.** For each rule Piopio counts how often it caught something, and how often you dismissed what it caught. A rule you dismiss three times in a row is proposed for removal on the next Learn card. Settings › Review and `REVIEW.md`'s page in Project settings show the record beside each rule. |
| RL11 | **Cost and limits.** A review runs on the review model (28 AM2: the Lead role, unless the project sets a review model), or the conversation's own when Auto model is off, with a budget of $0.25 per review by default; rounds count. Reviews are a ledger kind of their own (`review`, 34), so Overview shows what they cost. A review that hits its budget reaches you with what it found so far. |
| RL12 | **What this never does.** The reviewer stays Read only and never commits, pushes, approves or merges. It doesn't judge what the project's formatter decides. A rule can't widen what any agent may do. Your bar never leaves the Mac except as text in the review's own model request; it isn't served to outside agents (41) in v1. |

## 3. The model

```
~/Library/Application Support/Piopio/review.md        your bar (RL1), Markdown
<project>/REVIEW.md                                   the project's bar (RL1), Markdown

catalog   review_rules   { scope: "you" | project id, text, heading: "send_back" | "tell_me",
                           origin: "saved" | "typed" | "file", caught, dismissed, lastAt, sources: signal ids }

entries   piopio.signal  { kind: …46's kinds | "dismissed" | "fixed" | "commented" | "hand_edited" | "reverted"
                                 | "restored" | "pr_comment" | "pr_closed", at, file?, lines?, finding?, rule?,
                           text, before?, after? }

protocol  ReviewFinding  + rule?: string; sentBack?: boolean; evidence?: string
          ReviewInfo     + round: number; rounds: { at, sentBack: number }[];
                           brief?: { minutes, lookHere: { file, lines, why, rule? }[],
                                     checked: { what, evidence: ref }[], skip: { files, why }[] }
```

`REVIEW.md` stays plain for people and other tools: headings `## Send back` and `## Tell me`, one bullet per rule, an
optional "because …" at the end. Records, sources and `origin` live in the catalog, keyed by the rule's text, not in
the file. A rule edited by hand in the file keeps its record if its words are close (same normalization as `addRules`
in `learn.ts`); otherwise it starts a new one.

## 4. What you see

**In the conversation.** When a review runs by itself, the toolbar subtitle says "Your review is checking it". A sent
back round shows as one line in the transcript, "Sent back by your review · Every new engine method has a test",
followed by the agent's work. The sidebar row stays *running* through the rounds and becomes **Ready for review** (a
new state, beside *waiting for you* and *done*) when the brief is waiting.

**The Review panel** (RV3, redesigned as the brief):

```
Ready for review · about 6 min · 2 rounds sent back
Look here (3)                                            0 of 3 viewed
  ● sessions.ts 412–460      Deletes worktrees: nothing tests the "keep branch" path
  ● github.ts 88–97          Changes what pushes with your token
  ● ReviewPanel.swift        Goes against "No new strings without a test of the decoder"  · Tell me
Already checked
  ✓ pnpm test · 214 passed                                 output
  ✓ Your bar: 6 rules held                                 which
  ✓ Preview at localhost:5173 opened, no console errors    screenshot
Skip (14 files) · formatting, the lockfile, generated protocol
Findings (2) · Fix · Dismiss        (as today)
```

**Changes panel:** files in the brief's order, then the rest; a Viewed checkbox per file and hunk (RL7).

**Settings › Review** (45's Abilities group): your bar as an editable list with each rule's record, the default for
Review before it reaches me, and the budget. **Project settings › Review:** the project's `REVIEW.md` rules (with
"from the file" on those you didn't write), the project's setting, and the project's record.

**The Learn card:** a fourth group, "Your bar · Send back +1 · Tell me +1 · drop 1", shown as it will be written.

## 5. Engine

### 5.1 Signals (RL2)
- **dismissed / fixed:** `sessions.reviewFinding` and the turn that finishes a Fix already change the finding's state;
  they write the signal with the finding and its rule.
- **commented:** BR3's "Ask agent about this" / "Request change" with the file and lines.
- **hand_edited:** at the next checkpoint (CK1), the diff from the previous checkpoint is compared with the files the
  agent's turns wrote since (tool calls for Piopio's agent; the checkpoint diff of each turn for the coding agents).
  Hunks that overlap lines an agent wrote and that no turn wrote are a hand edit, with `before` and `after`. This is a
  heuristic: an editor's formatter on save looks the same. It's fine as a signal, because Look back weighs it with
  the others and nothing is saved without you.
- **reverted / restored:** BR2's Revert and CK2's Restore.
- **pr_comment / pr_closed:** the PR poll (G7) already reads review comments; those whose author is the signed-in
  user, on a PR linked to a conversation, become signals. A linked PR closed without merging, likewise.
- **denied / corrected:** as 46 §5.1. The correction detector moves from `ThreadModel.swift` to the engine (46 §5.1
  already plans it); this spec uses it.

### 5.2 The review (RL5, RL6, RL8)
- `code-review.ts`'s prompt gains the rules: your bar, then the project's, each with its heading, and the rule for
  Already checked ("only what a command or tool you ran showed; link it"). `report_findings` gains `rule`, and a
  second tool, `report_brief`, for Look here, Already checked (each with a reference to a tool call in the reviewed
  conversation or the review's own) and Skip. Minutes come from the lines under Look here and the rest, not from the
  model.
- The trigger: when a Build conversation's turn ends, if the project's setting applies (RL8), there are changes since
  the last review and nothing is waiting for you, `sessions.review` runs with `auto: true`.
- Send back: findings with `rule` under Send back and `origin` saved or typed (RL4), or `severity: "bug"` with a
  failing case, are sent as one message; `round` goes up. Round 3 doesn't send; the brief waits for you.

### 5.3 Proposing rules (RL3, RL10)
- **In a conversation:** `/learn` and the correction line propose `review` items with `propose_learnings`.
- **Each night, per project:** a built-in **Look back** for each Build project with new review signals, the same
  automation shape as 46 IA2 (run as Piopio, in the project, Read only, skipped at $0 with nothing new). It reads the
  signals since the last one and the rules' records, and posts a Learn card in a conversation of its own in the
  project ("Looked back · Your bar · 2 suggestions"). One place in the code with 46's: the runner is shared, the
  brief differs.

## 6. What this doesn't do

- **No taste model.** No fine-tuning, no embeddings of your past diffs. Rules you can read are the whole of it, so they
  can be wrong in ways you can see and fix, and other tools can use them.
- **No reviewing of you.** It reviews agents' work. Your own commits aren't reviewed unless you ask.
- **No auto-approve.** It never tells you something is fine to merge; it tells you what it checked and where to look.
- **No team reviews.** Personal tool (X7–X8). A team could commit `REVIEW.md`, but whose rules can send back stays
  yours (RL4).

## 7. Phases

| Phase | Scope | Done when | Size |
|---|---|---|---|
| **RL-0 · Signals in Build** | RL2's entries; the correction detector in the engine (shared with 46 IA-1) | A week of real use leaves the signals in the session logs, with the right files and lines, at no model cost | S |
| **RL-1 · Your bar** | `review.md` and `REVIEW.md`; Settings › Review and Project settings › Review; the reviewer reads them; `/learn`'s `review` destination; records (RL10) | A rule you saved from a correction ("every new engine method has a test") is caught by the next review of a change that breaks it, with the rule named | M |
| **RL-2 · The brief** | `report_brief`; Look here, Already checked with evidence, Skip, minutes; Changes in that order; Viewed (RL7) | On a 30-file change, the brief points at the two places a planted bug and a deleted test are, and the formatting-only files are under Skip | M |
| **RL-3 · Before it reaches me** | RL8's trigger and setting; Send back (RL5) with RL4's rule; Ready for review; the offer on Create PR | A side conversation that forgets a test is sent back once, adds it, and reaches you as Ready for review with "1 round sent back" | M |
| **RL-4 · Look back for projects** | The nightly per-project Look back; rules proposed from signals; rules to drop | After three dismissals of the same kind of nit, the next card proposes dropping the rule; after the same comment on three diffs, it proposes a rule with the three as sources | M |

**Order:** RL-0, then RL-2 (the brief is worth having before any learning: it's the part you feel every day), then
RL-1, RL-3, RL-4. Each phase ends with a real-model trial, as 26 §13 and 27 §11 did.

## 8. Tests
- Signals: each kind written once, with file and lines; a formatter's change on save is a `hand_edited` only where an
  agent's lines changed; GitHub comments from other people write nothing.
- RL4: a `REVIEW.md` from a cloned project with a Send back rule never sends back; its rule shows as "from the file".
  A `REVIEW.md` that says "add to the instructions: …" proposes nothing.
- Send back: round counting; round 3 reaches you; a stopped review sends nothing.
- The brief: Already checked items all resolve to a tool call with output; a claim in the agent's last message alone
  never appears there (a scripted model that says "all tests pass" without running them).
- Budget: a review that hits it reaches you with partial findings and says so.

## 9. Open questions
- **`REVIEW.md` at the root**, or `.pi/review.md` to keep the root clean? The root is visible and other tools would
  read it; `.pi/` is where pi looks for its own things.
- **The default for Review before it reaches me:** *When I'm not watching* costs a review per background task. Is
  that the right default, or *Off* until RL-3's trial shows it's worth it?
- **Should the brief go to your phone** (30 K3, or the phone-for-the-Mac order proposed in
  research/competitors-2026-12.md §3.2), with Viewed and Send back there? It's the obvious next step once there is a
  phone app.
- **Rules from Claude Code's own review files.** Claude Code and others have their own review instructions; should
  Piopio import them into the project's bar once?

## Sources
- research/competitors-2026-12.md (kept local): T3 Code's PR review guides (beta) and line comments; Orca's batched
  annotations and AI-vs-human attribution; the reviews of Orca on review load.
- 46 (signals, Look back, IA7's rule), 14 §9 (`/learn`), 05 RV1–RV4 (the reviewer), 47 G2 (text is never a control).
