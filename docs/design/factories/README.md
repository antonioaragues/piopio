# Factories · Building and testing a line

Product proposal for the Mac app, 2026-12-17. Companion to [spec 56](../../spec/56-factories.md),
especially SF3, SF9, SF14 and §4.4. The screens and defaults below are proposals. No runtime changes.

> **FA-0a concepts (2026-12-18).** Three directions for FA-0a's main screens (Line, the Ship gate, Setup), drawn
> after the user confirmed FA-0a's decisions: **A · Decisions first**, **B · A board of stations**, **C · Each job is a
> story**. Sources in [concepts/](concepts/) (a design canvas; `canvas.json` lays out the boards). A fourth row,
> **D · The mix**, is the proposed pick: A's Line (with B's time, turns and dollar bars) and Setup (with C's summary
> sentence on top), and C's timeline for a job's page, ending in the Ship gate. **Chosen by the user on 2026-12-18**;
> spec 56 §5 describes it.

> **A factory in its project (2026-12-26).** Every step of every job was a row among the project's conversations: four
> jobs made eight rows. Three ways out were drawn: **A · a row per job** (still grows with the work), **B · a row per
> factory** and **C · the factory with its live jobs under it** (rows that come and go). **The user chose B**, with the
> package glyph that was on the project's row, so it's clear it's a factory. It follows the coordinator, whose threads
> aren't listed either. The conversations are reached from their job, with a path back; spec 56 §5.1 and §5.2 describe it.

> **What to look at closely (2026-12-28, the user chose A; built).** The finished job's card doesn't tell a large or
> delicate change from any other. [Risk.html](Risk.html), a working mockup in light and dark, shows today's card and two proposals:
> **A · one row**, with an eye, for every reason (recommended: what failed or isn't proved keeps its place), and
> **B · a row each**. It gives reasons, not a level: “low risk” would invite merging unread on rules nobody has measured
> yet. Code decides from the diff's files, with SF15's paths, a size and yours from Setup. It only informs. Spec 56
> SF44 describes it as built: your paths are picked with **Add…** and shown under their row, for Setup's narrow column.

> **The check behind each requirement (2026-12-28, the user chose A; built).** You approve a brief that says “a test”,
> and a row of evidence doesn't say it opens. [Evidence.html](Evidence.html), a working mockup in light and dark, shows
> today's and two proposals: **A · In place** (recommended), with each command under its requirement in the brief and
> rows of evidence that open where they are, and **B · Quieter**, with the commands folded and an Output link per row.
> In both, a trial's line says that Triage was skipped and ends in Local preview, Check isn't ticked while something isn't
> proved, and Activate can't be pressed while something is missing, and says what.

> **Lines of your own (2026-12-28, chosen by the user; built).** The line's editor was drawn in the conversation, in
> eleven sheets: the line with its steps, the Add menu, a broken rule under its step, a step, the other factories that
> use the line, a note waiting for you, and Reproduce being taken out and put back. Spec 56 SF45 has the decisions.

> **Scenarios (2026-12-28, chosen by the user; built).** Checks of your own that the agents writing the code never see were
> drawn in the conversation, in four pictures: the list in Setup, the sheet that writes one and shows how it goes on the
> base, a job one of them sent back, with the exact words Implement was told, and the Ship card, where they come last.
> Spec 56 SF11 and SF49 have the decisions.

> **Initiatives (2026-12-28, chosen by the user; built).** Items too big for one job were drawn in the conversation, in four
> pictures: the plan waiting for you, the initiative as one row on Line with its jobs under it, a job that didn't make it,
> and the initiative's page when everything is merged and the whole doesn't work. Spec 56 SF26 and SF50 have the decisions.

> **When it asks you, and how it did (2026-12-28, chosen by the user; built).** Hands-off in Setup with its reasons to ask all the
> same, the unread brief at Ship, and History's figures with a reverted merge were drawn in the conversation. Spec 56 SF51 to SF53
> have the decisions. Your rules for Review (SF54) and what the factory learns (SF55) were drawn with them, and are built.

> **Lights out (2026-12-28, chosen by the user; built).** The third choice in Setup with what's missing, the sheet that turns it on, a job
> that asks all the same, Merged on its own on Line, and going back to Hands-off after a revert were drawn in the conversation. Spec 56
> SF56 has the decisions. The sheets for Linear's and Jira's events were drawn too, and aren't built.

> **Merged into spec 56 (2026-12-17), then revised after two reviews.** This proposal set the first version's
> scope; the spec now holds the decisions (SF1–SF26), and the SF numbers and section references above are from an
> earlier draft. Where they differ, the spec wins. The main differences:
> - **Lines you shape (SF2–SF3).** The line lives in a playbook, as stations of eight kinds checked by a validator;
>   FA-0 lets you edit each station's instructions, runtime and limits, and FA-1 lets you compose your own line.
> - **Ship owns publishing (SF12).** Draft pull requests, CI waiting and fixing inside Ship, and 05's PR loop stepping
>   aside for factory jobs.
> - **Re-verify on request (SF13).** When the base moves, Merge is disabled until you ask to update and re-check.
> - **The trial (SF21).** A filtered network and no push URL; its evidence carries the job straight to Ship when
>   nothing changed, so §3's "starts a fresh job" no longer holds: the trial's own job joins the line.
> - **Reservations per model request (SF17),** capped, settled at the real cost, with free models apart from unknown
>   prices, and the monthly budget.
> - **Outsiders' comments left out and a snapshot per job (SF1, SF5);** no version history in FA-0.
>
> The mockup of every screen is [Factory.html](Factory.html).

> “For piopio, take GitHub issues labeled factory. Show me the plan, fix each issue in its own
> branch, run the project checks, and let me decide what goes into main.”

Piopio turns that request into a **draft**. The user can see exactly which issues qualify, which
steps can change files and where the line waits. They can try one issue privately before taking
on a backlog. Success is a reviewed change with evidence and a clear decision for the user.

## 1. Finding the builder

- **New (+) → Factory** and command search work before the first factory exists. A project's
  settings also offer **New factory** with that project selected. A chat request opens the same
  editor through a **Review draft** card. Creating the draft never starts background work.
- Once there is a saved draft or an active factory, show **Factories** just below **Automations**.
  Its count is the number of unresolved decisions. Home and Factories open the same decision.
- The index groups factories by project. Each row gives the name, source, running / waiting
  counts, last result and state. A stopped line puts the reason where the last result would be.
  Select a draft to edit it or a running factory to see **Line**. **Setup** reopens the builder.
- Keep the Mac sidebar, [grey typography](../grey/README.md) and native controls. Use one primary
  action, hairlines between steps and a card for the decision that needs attention. On narrow
  windows the inspector opens below the selected step. Preserve selection when navigating back.

## 2. New factory

Pick a Git project, then start with **Issue to PR** or describe the work in one sentence. In the
first release both routes produce the same editable six steps. If a request needs an unsupported
source or permission, name the gap and leave activation disabled until the user resolves it.
Later templates can specialize the steps, e.g. **Bug fixer** requires a failing test before a fix.

~~~text
Factories / Issue to PR                              Draft · This Mac
piopio    GitHub issues labeled [factory]    [Preview matches]

Line                                        Selected step
  1  Triage    Check eligibility     Auto    Shape
  2  Shape     Write the brief       Ask     Read only · Planning role
  3  Build     Implement             Auto    Include an observable result,
  4  Prove     Run checks            Auto    exclusions and a test plan.
  5  Review    Inspect the diff      Auto    Output   job.md
  6  Ship      Prepare PR            Ask     Next     Wait for approval

2 at once      $3 per job      $15 per day      This Mac, while awake
                                          Save draft    Try one issue
~~~

**Intake.** Choose manual queue, GitHub label or both. Preview uses read-only metadata and
local rules. List each matching issue with a reason for **Eligible**, **Needs acceptance** or
**Skipped**. Show stale data and authorization failures explicitly. An empty successful search
offers a manual sample. Unknown authors wait for acceptance before any model spends money.
Treat issue bodies and comments as external text. Only a user action can change the configuration.

**Line.** Select any step to see its input, instructions, executor, allowed actions, expected
output and failure path. For the first release the order, minimum approvals and permission
ceilings are fixed. The user can edit the brief instructions and select available roles within
those ceilings. The project's own approval rules always apply.

| Step | Evidence it produces | On failure or uncertainty |
|---|---|---|
| Triage | Source identity, eligibility and size | Show why the item waits or was skipped. Offer a draft question for ambiguous work. |
| Shape | Editable brief with scope, exclusions, observable result and checks | Wait for **Approve**, **Edit** or **Decline**. No code changes before approval. |
| Build | Branch, diff and tests in this job's worktree | Stop at the round or cost limit. Keep the diff for inspection. |
| Prove | Project check and test output tied to a commit | Return the observed failure to Build. A missing check or interrupted run stays unverified. |
| Review | Separate read-only review of the diff against the brief | Return actionable findings to Build. Escalate unresolved findings to the user. |
| Ship | PR description, exact revision, evidence, CI and merge status | Block merge on stale evidence, unmet repository rules or missing approval. |

Prove and Review share two automatic returns to Build. Every new commit invalidates their
previous results. A change to the base branch requires an update and fresh checks and review.
After the second unsuccessful repair, show **Inspect**, **Edit brief** and **Cancel job**.
Hidden scenarios and satisfaction scoring belong to FA-2. In FA-0 show actual check results only.

**Limits.** Start with two concurrent jobs, $3 per job and $15 per local calendar day, editable
before activation. The engine reserves spend against both caps before parallel requests. If it
cannot bound the cost, block paid execution and identify the affected provider. A job that has
used its allowance waits. A depleted daily budget stops the line. Waiting jobs release their
execution slots. Show actual spend and the time of the next daily reset.

## 3. Try one issue

The preview and the trial answer different questions. **Preview matches** explains selection
for free. **Try one issue** runs real work locally and may spend the displayed allowance.

1. Select one eligible item or paste a sample. Check project trust, Git, configured role access,
   worktree support, check command and tests. Verify GitHub access for GitHub intake or delivery.
   Link each missing prerequisite to its setting. Drafts remain editable.
2. Show what will run, the maximum spend, and any project setup scripts. **Start trial** applies
   the same budget, project approvals and isolation as a job. Disable publishing tools and
   credentials. Block the trial if the executor cannot enforce those restrictions.
3. Stop at Shape. For example, issue #412 says “Export crashes on empty files.” The brief says
   “Export an empty conversation as valid JSON containing an empty messages array. Keep non-empty
   exports unchanged. Add regression tests for both.” Editing it updates the input to Build.
4. End at a **local PR preview** with the diff, exact checks, review, elapsed time and spend.
   No push, PR, issue comment, merge or source subscription. A trial never consumes an issue.
   **Discard trial** only cleans up the trial's own worktree after confirming unsaved changes.
5. **Activate** summarizes the current revision, permissions and intake. A trial is optional.
   If settings changed after the trial, label its result **Tested an earlier draft**. Activation
   starts with new matches only. Existing items, including the sample, require explicit selection.
   A selected trial issue starts a fresh job, with that cost disclosed before activation.

## 4. Operating the line

**Line** opens on pending decisions followed by running jobs and their current step, elapsed
time and spend. **Intake** holds the queue and skipped items. **Setup** edits the next version.
In FA-0 completed jobs stay in Line's history. Add **Shipped** and **Numbers** in FA-3.

For #412, Shape approval authorizes work on the brief. On an active line, activation authorizes
opening PRs in the named repository once checks and review pass. The Ship decision shows the
PR, diff, test output and CI for the exact head. **Merge**, **Send back** with a note, or **Close
PR** affect this job alone. A PR awaiting CI or review remains open. Count it as shipped only
after the repository confirms merge. No automatic merge, release or deploy in this version.

**Stop the line** blocks new work and publication immediately. In-flight steps pause at their
next safe boundary. Show the reason, paused jobs and any operation already submitted. **Resume**
rechecks limits and trust. **Cancel job** stops a single item while preserving its evidence.

## 5. Implementation boundaries and release checks

Reuse [Automations](../../spec/27-automations.md) for intake and [Build](../../spec/05-build.md)
for sessions, worktrees and review. For FA-0 persist a fixed sequence with checkpoints. The
general [steps runner](../../spec/36-listeners-and-steps.md) is a later migration. Keep the draft
and approved versions in Piopio's project data. A job pins its version and approved brief.
Tightened limits, revoked permissions and stop actions apply immediately to all versions.

| Acceptance test | Expected result |
|---|---|
| Save from chat, quit, reopen from the sidebar | Same draft, zero jobs and zero subscriptions. |
| Preview a member's issue, an outsider's issue and one with an open PR | Eligible, needs acceptance and skipped, with individual reasons. |
| Run a trial and inspect GitHub and the ledger | No remote writes. Spend is counted once against the day's cap. |
| Activate with five explicitly selected eligible issues, replay one event | Five jobs, at most two executing, one worktree per Build and at most one PR per job. |
| Restart after submitting a PR or answer the same approval from two views | Reconcile by repository and branch before retrying. Only one decision takes effect. |
| Change the head while the merge decision is open | Disable the old action. Require checks, review and approval on the new revision. |
| Stop while a job is about to publish | No new publication starts. Resume shows the exact next step. |

Pilot on piopio with five small issues. Record PRs opened, merges, failed checks, manual
interventions, spend and review time. The long-term measure is human minutes per merged change,
read alongside reverts and failed jobs. A fast line that leaves hard cases unresolved should
make those cases visible.
