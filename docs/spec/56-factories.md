# 56 · Factories: a project that takes work in and ships it

Status: draft 2026-12-17; FA-0a and FA-0b are built, and FA-5 is started (§16 says what is there), and FA-0b's five real items went to merged on 2026-12-31 (§16); FA-1's Projects board and Linear and Jira on your server, and FA-5b's events, were built on 2027-01-01 (§16), leaving FA-1's automations on a server; what FA-0a needs from §3 was confirmed as written by the user on 2026-12-18 (§3
says which); the rest is proposed. Trackers and code hosts (SF31–SF36) were added on 2026-12-19, proposed. Written from a conversation
with the user ("could you propose a spec for a section to build software factories? how would that be inside
Piopio?"), merged the same day with the design proposal in
[docs/design/factories/README.md](../design/factories/README.md) (drafts, preview, trial, evidence tied to a commit,
exactly-once publishing), and rewritten the same day after two independent reviews: one on the product (a line you
design, reusable processes, evidence per requirement, initiatives) and one on the engineering, checked against the
engine (cost reservations, outside comments, the trial's ssh-agent hole, two loops pushing to one pull request,
re-runs when main moves). Revised again the same day after a third review, against the repository as a pilot and the
phone app's spec ([57](57-phone-app.md)): a smaller first version (FA-0a), evidence the engine records rather than a
model, a limit on what waits for you, and a ceiling for jobs on a plan (SF27–SF30). §15 says what was taken from each
and what wasn't. **The user chose on 2026-12-18 to work on factories before the phone app (57).** Factories aren't in the launch's closed
scope; whether FA-0a is built before the launch is still to say. Mockups: FA-0a's screens are row D of
[docs/design/factories/concepts/](../design/factories/concepts/), chosen by the user on 2026-12-18 (§5); the later
screens are in [docs/design/factories/Factory.html](../design/factories/Factory.html).

It builds on 05 (worktrees, Diagnostics, `/goal`, Review by an agent PAR4, Issues and the fix loop PAR7), 17 §5 (PR
events), 26 (playbooks are skills, project lessons go to `NOTES.md`), 27 (automations), 28 (roles), 29 (asking before
credits), 30, 33 and 55 (where it runs), 31 (coding agents), 32 (`/parallel`), 34 (the ledger and the monthly
budget), 36 (listeners and steps), 39 (the network filter), 46 (Look back and Learn cards), 47 (security), 49 (your
bar), 51 (try with several) and 52 (project scripts, plan limits, SM2 issues, SM4 merge, PH3 keep awake). For factory
jobs it takes publishing away from 05's PR loop (SF12); it changes no other decision. In its last phase it adds one
permission that doesn't exist today: merging without asking, under conditions (SF15).

**The idea in one line:** a factory is a line a project keeps running: work comes in (issues, a queue, errors), each
item goes through stations you can shape (specify, build, check, review, ship) in its own worktree, each requirement
is proved by evidence tied to the exact commit, and you're asked only at the gates. You look after the line, not every
diff.

## 1. Why

- **The field moved from "an agent in a conversation" to "a line of agents".** Several teams now describe a *software
  factory*: specs and scenarios go in, agents write the code, machines check it, and people set the bar and handle
  the exceptions. StrongDM's version goes furthest (no person reads the code line by line; scenarios are kept from
  the agents that build, like a holdout set; fake copies of the services it talks to). Dan Shapiro's levels of AI
  coding end in a "dark factory". Factory.ai's Droids take tickets to pull requests. (From memory, §14.)
- **Piopio has every part, one conversation at a time.** An issue becomes a conversation in a worktree (PAR7), `/goal`
  keeps it going, the project's check runs, an agent reviews it (PAR4), the pull request's CI and comments come back
  to it (17 §5), automations start work by themselves (27), and Build runs in the cloud (30 K7, 33). What's missing is
  the line: many items without a conversation for each, a measure of done that isn't the builder's own word, limits
  that hold across items, one place to see the flow, and a way to say how *your* work should be made.
- **The bottleneck has moved.** Writing code is cheap; saying what you want and proving you got it isn't. A factory
  writes the requirements down before code (the brief), proves each one with evidence, and puts you where your minutes
  matter: at the gates.
- **A process you design, not an issue bot.** A line with six fixed stations is an automation of issues. What makes it
  a factory is that you decide its stations, reuse it across projects, and, later, give it a whole feature to break
  into jobs (SF26): "an expenses app for iOS in SwiftUI, $50, ask me the product decisions, show me each feature".
- **Piopio is maintained by agents.** Its own repository is the first factory.

**What it isn't.** Not 51 (one task, several attempts) and not `/parallel` (one conversation's task, split in parts).
Not an automation by itself (one run per trigger, no items, stations, limits across runs or notion of done). Not
teams again (26 CL5): a station is a part of a playbook, not a persona. Not a kanban you drag (52). Not deploys: a
factory ends at a merged pull request.

## 2. The words

| Word | What it is |
|---|---|
| **Factory** | A line bound to one project: its sources, models, permissions, limits and where it runs. Kept in Piopio's project data. |
| **Playbook** | How the work is made: the line's stations, their instructions and their quality bar. A skill (26 CL6), so it's a folder you can copy, export, import and use in other projects. A factory uses one playbook. |
| **Station** | One step of the line. It has a **kind** (§3, SF3) that says what it may do, and a gate. |
| **Job** | One item going through the line, in its own worktree. |
| **Brief** | `job.md`: what the job changes, its numbered requirements and how each will be checked. |
| **Evidence** | What a check showed for one requirement, on one commit. |
| **Initiative** | A big item that becomes several jobs with dependencies, closed when the integrated result passes its own requirements (SF26, SF50). |

## 3. Decisions (proposed 2026-12-17; FA-0a's confirmed 2026-12-18)

The **When** column says which phase (§10) delivers each decision. FA-0 comes in two parts: **FA-0a**, the smallest line
that can be judged (your own queue, one job at a time, ending at a draft pull request), and **FA-0b**, which opens it to
GitHub issues and to merging.

**Confirmed (the user, 2026-12-18, "confirm as written"):** every part whose **When** says FA-0a, with its numbers as
they stand: SF1, SF7, SF9, SF10, SF22, SF27, SF28 and SF30 whole; Issue to PR (SF2); the eight kinds, in the
playbook's order (SF3); the queue (SF4 b); the snapshot (SF5); Implement without Reproduce (SF8); the draft pull
request (SF12); exactly once for the push and the draft pull request (SF14); Supervised (SF15); Stop the line by hand
(SF16); one job at a time with the job's and the day's budgets (SF17); this Mac (SF18); the row, Line and Setup
(SF24); and the gate's shape (SF29).

**Confirmed (the user, 2026-12-20):** every part whose **When** says FA-0b, as written: GitHub issues with outsiders
and the code filter (SF4 a, SF5, SF6); Bug fixer with Reproduce (SF2, SF8); CI's returns, Merge on the verified commit
and Update and merge (SF12, SF13); the rest of exactly once (SF14); two jobs at once with reservations kept on disk
(SF17); drafts, Preview matches and Try one issue (SF19–SF21); All factories, Intake and History (SF24); and GitHub's
adapter, who's one of yours on GitHub and linking on GitHub (SF31, SF33, SF34). One change of order: **Try one issue
(SF21) is built last in FA-0b**, after the rest. A pull request comment, yours included, goes to the Ship card, not
back to Implement (§12). Everything marked FA-1 or later is still proposed.

### What a factory is

| ID | Decision | When |
|---|---|---|
| SF1 | **A factory belongs to one project** with a git repository; a project may have several. It's kept in Piopio's project data, never in the repository, so a job can't change its own factory and nothing in the repository becomes configuration. Each job keeps a **snapshot** of the factory's configuration and its approved brief when it starts: changes apply to new jobs. Tighter limits, revoked permissions and Stop apply at once to every job. | FA-0a |
| SF2 | **The line lives in a playbook.** A playbook (a skill) holds the stations, in order, each with its kind, name, instructions, inputs and outputs, and the bar. The factory binds it to a project: the sources, the models or coding agents for each station (within what the kind allows), permissions, limits and place. One playbook serves many factories ("iOS app development" in five projects). Credentials and permissions never live in the playbook. Changing a playbook that an active factory uses shows the change and asks, per factory, before it applies. FA-0 ships two built-in playbooks, **Issue to PR** first and then **Bug fixer**; you can copy one and edit its instructions. | Issue to PR FA-0a; Bug fixer FA-0b |
| SF3 | **Station kinds, and a validator.** Every station is one of: **Triage** (reads the item, returns accept, ask, split or decline), **Research** (reads and gathers context), **Specify** (writes the brief), **Design** (writes a design note in the job's data), **Implement** (changes code and tests), **Check** (runs checks and records evidence, SF9), **Review** (reads the diff against the brief, with what Check found on that commit) and **Ship** (pushes, opens and merges, SF12). The kind sets the ceiling: only Implement changes files, only Ship writes to the remote, the rest are Read only. The validator refuses a line that breaks a rule: one Ship, last; a Specify before any Implement, with nothing changed before its brief is approved; a Check and a Review after the last Implement; a station's budget within the job's. In FA-0 the order is the playbook's and you edit each station's instructions, runtime and limits; from FA-1 you add, remove and reorder stations from the kinds, and the validator arrives with that. A kind and its station have the same name unless a playbook says otherwise (Reproduce and Fix are Implement). | Kinds FA-0a; validator and composing FA-1 |

### Taking work in

| ID | Decision | When |
|---|---|---|
| SF4 | **Sources.** (a) **GitHub issues** with a label (`factory` by default), read in full, every page, and (b) **the factory's queue**: type or paste items, or **Send to factory** from a conversation. Later (c) **Linear or Jira** (SM2; how they're read and written, SF31–SF35) and (d) **an automation's result** (a Sentry error, a failing nightly run). The factory records which items it has seen and which already matched when it was activated. The same item enters once; **Re-queue** starts it again on purpose (SF22). The queue comes first because it works for a repository with no issues, like Piopio's own: an item can also be **a phase of a spec** ("56 FA-0a"), whose Done when becomes the brief's first requirements. | (b) FA-0a; (a) FA-0b; (c), (d) FA-1 |
| SF5 | **Outside text, and a snapshot.** An item's body and comments are fenced as outside text. An item whose **author** isn't one of the repository's people (`author_association` OWNER, MEMBER or COLLABORATOR) waits for your **Accept** before any model reads it. **Comments** from outsiders on any item are left out by default ("3 comments from outside the repository left out · see on GitHub"); you can include them by hand on the job. The item, its included comments and its labels are **frozen when the job is made**: a later edit or comment doesn't reach the job; the card says "#412 changed since this job started" and offers Re-queue. | The snapshot FA-0a; outsiders FA-0b |
| SF6 | **Triage costs nothing unless the source is noisy.** A code filter ($0) runs on every item: label, an open PR already, a duplicate, too long for one job. Lines that take your own items (the queue, a label you set) have no Triage station: Specify can answer **needs clarifying** (with a draft question you post) or **split** (with the parts as new items) when it can't write a brief that fits one job. Lines on noisy sources (a `bug` label anyone can set, Sentry) put a Triage station first; an item of yours passes it without a model, and the job's line shows it as skipped. | FA-0b |

### Doing the work

| ID | Decision | When |
|---|---|---|
| SF7 | **The brief: requirements before code.** The Specify station writes `job.md`: what changes; **Done when**, as numbered requirements, each marked *critical* or not, each with how it will be checked (a test, a command, a page of the preview, a screen in the Simulator); and **Won't do**. Nothing in the worktree changes before you **Approve** it; **Edit** changes what Implement gets; **Decline** ends the job. | FA-0a |
| SF8 | **Implement to the check.** Implement works in the job's worktree in goal rounds (05 `piopio-goal`) until the project's check and the brief's tests pass, or its rounds (8) or its budget run out; then it stops and keeps the diff. It runs on the project's Build role or a coding agent on your plan (31), plans first, after the project's Setup script (52 PJ1) when there is one. Bug fixer has two Implement stations: **Reproduce** (a test that fails on the base, which is evidence of its own) and **Fix**. Later an L item may run as Try with several (51). | FA-0a; Reproduce FA-0b |
| SF9 | **Evidence for every requirement.** **The engine runs the checks and records them, never a model:** for each requirement of the brief and for the project's own checks, the command, the commit, its exit code, the tests by name where the runner reports them, and the output: `{ requirement, how, commit, result, output }`. Policy: the build, where the project has one, and the existing tests must pass; every critical requirement needs passing evidence; no test that passed on the base may fail (regressions); the review must have no blocking finding. A non-critical requirement may fall below its bar only by the factory's own threshold, shown per requirement, never as an average. A critical requirement with no evidence, a missing check or an interrupted run leaves the job **unverified**, never passed. A test that isn't deterministic, or gives different results on the same commit, runs again, and every attempt is kept, so a pass on the second try still shows the first failure. Evidence belongs to its commit: any later change makes a check's result stale, and the review's too when the job's own diff changed (SF13). Later: performance against the base under the same conditions. Until scenarios arrive (FA-2) the agent that writes the code also writes its tests, so three rules hold from the start, all in code: **a new test must fail on the base** before it counts as evidence (a test that passes without the change proves nothing) and pass in a clean copy of the job's commit made the same way (or what it lacked was the copy, not the change), unless the brief marks the requirement as *keeps working*; **a change to a test that already existed** is listed first on the Ship card, with its diff (the reproduction's own test too, when a line of it is gone or changed, not when another test is added beside it); and **a skipped test isn't a passed one**: several runners exit 0 when a filter matches nothing or only skipped tests, so a command that ran no test, by its runner's own totals, leaves its requirement unverified and says why (2026-12-28; `go test` tells of a skip only with `-v`). What can't run in the sandbox is listed as **not covered here** (SF30), and a critical requirement that depends on it stays unverified until CI or you cover it. | FA-0a |
| SF10 | **Two returns, shared.** Check, Review and Ship's CI (SF12) share **two** automatic returns to Implement, each carrying what failed (observed against expected, or the finding, or the failing job's log). After the second, the job waits for you with **Inspect**, **Edit brief**, **Cancel job** and **Re-queue**. A return that commits nothing and fails the same checks isn't followed by another: the job waits for you then, with what Implement said, since the brief's check may be what's wrong (2026-12-26). A failed CI is **run again once per commit** before it counts as a return (2026-12-27). | FA-0a |
| SF11 | **Scenarios the builder never sees.** A scenario is a story of use with a command that checks it, with an ID, marked critical or not, kept in the factory's data (`factories/<id>/scenarios.json`), never in the repository. Check runs **all of them on every job**; a critical one that fails sends the job back, the others are only shown to you (changed 2026-12-28: before, those the brief named plus the critical ones). Only commands for now: a walk through the preview (22) or the Simulator comes later. What goes back to Implement is observed against expected, never the scenario's text. Sandboxed commands can't read Piopio's data folder; the read tools ask, and in a job nobody is asked, so they're refused. Coding agents run outside the sandbox (47) and can't be a step of a line yet. Specify doesn't propose scenarios: they'd stay in its conversation (changed 2026-12-28). | FA-2 |

### Publishing

| ID | Decision | When |
|---|---|---|
| SF12 | **Ship owns publishing.** For a factory's job, only the Ship station writes to the remote; 05's PR loop doesn't act on its pull request. Ship pushes the branch and opens a **draft** pull request (description: the brief; "Fixes #n"), so no reviewer, CODEOWNERS or paid CI is pinged as if it were ready. Waiting for CI is part of Ship, and the job gives up its place among the jobs at once while it waits. A failed check returns to Implement as one of SF10's two returns, under the job's budget, followed by Check and Review again on the new commit. Comments on the pull request from the repository's people reach the Ship card, not the agent: you send them back with **Send back**. **Merge** marks the pull request ready (GitHub's GraphQL `markPullRequestReadyForReview`; its REST update can't) and merges it with a method the repository allows (52 SM4), **naming the verified commit** (`sha`), so GitHub refuses if the branch moved since. In FA-0a the factory stops at the draft: the card shows CI, you merge on GitHub, and the factory notices. A job is **shipped** only when GitHub confirms the merge. | The draft pull request FA-0a; CI returns and Merge FA-0b |
| SF13 | **When main moves, re-run what's free.** Piopio's own `main` takes about eleven commits a day, so blocking Merge on every move would block nearly every job, and re-running everything would pay for the review again each time. When the base moves, the Ship card says "Base moved · 6 commits" and Merge becomes **Update and merge…**: the factory merges the base in, runs the commands again (Check, which costs time but no model), and asks you to merge when they pass. **The review runs again only if the job's own diff changed** (a conflict was resolved, or the same files moved under it); otherwise its findings stand, marked with the commit they were made on. Nothing runs by itself before you ask. A conflict is one of SF10's returns. In Lights out (SF15) the factory updates only the job next in line to merge, one at a time, like a merge queue. | FA-0b |
| SF14 | **Exactly once.** Before every write to the remote (push, draft PR, comment, ready, merge) the factory records an **intent** with an operation ID; after it, the result. After a restart, an intent with no result is reconciled first: the branch's head, a pull request from that branch, the comment by its marker, the merge state. If that still can't say what happened, the job stops and asks, and never retries blindly. An approval answered from two places takes effect once; a replayed intake event doesn't make a second job. | Push and draft PR FA-0a; the rest FA-0b |

### Trackers and code hosts (proposed 2026-12-19)

Added at the user's request ("compatibility with GitHub, Jira, Linear, etc."). Before this, SF4 named Linear and Jira as
later sources and said nothing about what goes back to them, how an issue and its pull request find each other, or
code hosts other than GitHub.

| ID | Decision | When |
|---|---|---|
| SF31 | **Where work is tracked and where code lives are two things.** A factory has one **code host**, where its repository, pull requests and CI are (GitHub only until SF36). It also has any number of **trackers** it takes items from: GitHub issues, Linear and Jira, with others later. An item from Linear becomes a pull request on GitHub, and each one points to the other (SF34). Each tracker is one **adapter** in the engine, the same adapter 52 SM2's "Work on an issue…" uses, so a tracker added for one is there for the other. An adapter does five things. It **finds** the items that match a source's filter, every page. It **reads** one in full: its body, its comments with their authors, labels, priority, estimate, parent and links. It says whether the **author is one of yours** (SF33). It **writes** a state or a comment (SF34). It gives the item's **key and address** (`#412`, `ENG-123`, `APP-42`). Preview and Activate (SF19, SF20) check each of the five the factory uses, and when the tracker doesn't offer one they name it ("Jira's server offers no transitions here: write-back is off"). The queue isn't a tracker: it has no adapter and nothing to write back to. | GitHub's adapter FA-0b; Linear and Jira FA-1 |
| SF32 | **Reading Linear and Jira.** The factory reads through the connectors that already exist (12 C3: Linear's and Atlassian's own servers, one sign-in, no API key to paste). Code calls their tools, never a model, as `memory.ts` already calls a store's tools through a mapping. **The filter** is the tracker's own. In Linear it's a team, with a label (`factory` by default), a state or an assignee. In Jira it's a JQL query built from the same three fields (`project = "APP" AND labels = "factory" AND statusCategory != Done`), or one you type (built 2027-01-01, §16). On this Mac the factory looks every **5 minutes** while the Mac is awake, and again on Intake's **Look Again**. Linear's source needs at least one of the three fields, so nobody hands over a whole team. Events (Linear's and Jira's webhooks) need somewhere to receive them, so they wait for a server (SF18; 12 says the same for Linear as a trigger). **What maps to what:** the title and description, with Jira's rich text turned into Markdown, and the labels. **Priority** orders the queue: Linear's Urgent to Low, Jira's priority, GitHub's `priority` label. An **estimate** above the factory's threshold, set in Setup, is **left out, with the reason**, and **Take It Anyway** takes it (the user, 2026-12-28; before, it went to Split). **Acceptance criteria** become the brief's first requirements, as a spec phase's Done when does (SF4): Jira's acceptance criteria field (a custom field, found by its name), or a checklist in a Linear description. A parent and sub-issues are kept as links. From FA-3, a Linear project or a Jira epic can be an initiative (SF26). Attachments and images aren't read in FA-1, and the card says how many were left out. SF5's snapshot holds for every tracker. | FA-1 |
| SF33 | **Who's one of yours, per tracker.** This is SF5's rule, with each tracker's own idea of membership. **GitHub:** `author_association` OWNER, MEMBER or COLLABORATOR. **Linear:** a member of the workspace who isn't a guest. An issue made by an integration on someone else's behalf (Linear Asks from Slack, a support tool, an email to the team's address) counts as outside, because the text is a customer's. **Jira:** someone with an Atlassian account on the site, except in a service project (Jira doesn't say who has a licence). A Jira Service Management customer, an anonymous portal request and an issue made from an email are outside. Comments follow the same rule. **When the adapter can't tell, the item is outside.** Outside items wait for your Accept, and outside comments are left out, as with GitHub. | GitHub FA-0b; Linear and Jira FA-1 |
| SF34 | **Linking costs nothing; writing back is something you turn on.** Every job **links** to its item without writing to the tracker. Its branch carries the item's key (`factory/eng-123-short-title-<job>`, `factory/app-42-…`). The pull request's title starts with the key, and its description names the item with its address ("Fixes #412" for a GitHub issue, "Fixes ENG-123" for Linear). Where a team has Linear's or Jira's own GitHub integration, the pull request then shows on the issue and moves it the way the team set up, and Piopio doesn't move what those integrations move. **Writing back** is off by default. You turn it on per factory in Setup, and Activate's summary lists it. It can do three things: (a) **move the state**: started → the team's In Progress, pull request opened → In Review, shipped → Done, each mapped in Setup to a state the tracker has (Linear's workflow states, Jira's transitions, the Status field of a GitHub Projects board for GitHub issues, built 2027-01-01, §16); (b) **keep one comment** per job, edited in place by its marker rather than added to, saying where the job is, with a link to the pull request; (c) **post questions**: Specify's *needs clarifying* (SF6) posts on the item only after your **Post**. Writes are code through the adapter, never a model's tool call. Each is an intent and a result (SF14, `what: "state" \| "tracker_comment"`), Stop blocks it (SF16), and a trial makes none (SF21). A declined or cancelled job writes nothing back except, if you ask for it, its comment. The factory **never** assigns, relabels, closes, deletes or edits an item's text. | Linking GitHub FA-0b; Linear and Jira, and writing back on all three, FA-1 |
| SF35 | **The item changes while the job runs.** Each look (SF32) notices a change, and as in SF5 the card says "ENG-123 changed since this job started" and offers Re-queue. If, before Ship, the item is **closed, cancelled or moved out of the filter**, or you lose access to it, the job pauses and asks: **Cancel job** or **Keep going**. Being in another state isn't leaving the filter: the job's own start moves it. If someone else is assigned the item, the card says so (not built). Once a job is at Ship, nothing on the tracker changes it. | FA-1 |
| SF36 | **Other code hosts.** Until FA-6 a factory's repository is on GitHub. Ship talks to the code host through one interface with six operations: push a branch; open a draft change and mark it ready; read the checks on a commit; merge a named commit with the methods the repository allows; read the default branch's protection; say who's a member. So **GitLab** (merge requests, `Draft:`, pipelines, merging with `sha`, approval rules) and then **Bitbucket** are adapters, not a second Ship. GitLab comes after 05's GitLab for Build and reuses it (sign-in, self-managed addresses), and GitLab issues come with it as a tracker. Until then, a repository whose remote isn't on GitHub can't activate a factory, and Setup says why ("this repository is on gitlab.com; factories work with GitHub for now"). Other trackers (Asana, Shortcut, ClickUp, Azure Boards) need an adapter each, once 12 has a connector for them. Sentry stays an automation's result (SF4 d), not a tracker. | GitLab and Bitbucket FA-6; other trackers unplanned |

### You, gates and limits

| ID | Decision | When |
|---|---|---|
| SF15 | **Gates and presets.** The first versions are **Supervised**: Specify and Ship ask, and their gates can't be lowered; the rest go on their own. **Hands-off** (only Ship asks, unless there's a reason: SF51) is yours to choose. **Lights out** (nothing asks, the factory merges) comes last, off until you turn it on for one factory, after its last **10 merges have no revert**, and checked for **every job**: the project is trusted (47 G3); the default branch requires checks, read from branch protection *and* rulesets, both readable without being an administrator (when GitHub can't say, nothing merges); every critical requirement has passing evidence; the review found nothing to send back or tell you; the diff touches none of the always-ask paths (CI workflows, `AGENTS.md`, `REVIEW.md`, the playbook, migrations, key-like files, new dependencies, and yours); the day's budget isn't spent. A job that misses one falls back to Hands-off with the reason. It runs on a server, or on this Mac with **Keep this Mac awake** (52 PH3). Nothing is ever pushed to the default branch. | Supervised FA-0a; Hands-off FA-4; Lights out FA-5b |
| SF16 | **Stop the line.** A factory is *draft*, *active* or *stopped*. **Stop the line** blocks new work *and every write to the remote* at once, CI fixes included; steps in flight pause at their next safe boundary, and the card shows the reason, the paused jobs and anything already sent. **Resume** checks limits and trust again first. **Cancel job** stops one job and keeps its evidence. **It also stops by itself** when three jobs in a row fail at the same station with the same error, and waits for **Resume**: the jobs under way finish, and none new starts. **It goes on hold, and goes on by itself** (confirmed by the user on 2026-12-28, with the mockups; before, these stopped it too) while main's head is red (from GitHub's check runs on it, not a local run), when the day's budget is spent, and when a plan hits its limit (52 B). With main red, jobs under way go on but nothing merges; **Start Anyway** lets jobs start and merge until main passes again, for the one that fixes it. With the budget or the plan out, jobs wait where they are. The stop is one notice on Home, never one per job; a hold is only on the factory's page. | FA-0a; automatic stops FA-1 |
| SF17 | **Limits that hold before spending.** Jobs at once (1 in FA-0a, then 2), a budget per job ($3) and per local day ($15), editable before activation, with the next reset shown. Every **model request** on API credits is capped (16k output by default, per station) and **reserved** before it's sent: its input plus the capped output at the model's price, against the job's, the day's and Piopio's monthly budget (34 OV3, which holds factories like automations at 100%). When it ends, the reservation is settled at the real cost. Reservations are written down and reconciled after a restart. A model whose price is known to be $0 (local, free) runs without one; a model on credits with **no known price** doesn't run, and the card names it. A request on a plan reserves no dollars; its ceiling is SF28's. A job that spent its budget waits; a spent day puts the line on hold until midnight, or until you raise the limit (SF16). Jobs waiting for you or for CI release their place. Every request is a ledger row of kind `factory` (34). | One job at a time FA-0a; parallel jobs and reservations kept on disk FA-0b |
| SF18 | **Where it runs.** On this Mac, saying "runs while this Mac is awake" as automations do, with Keep this Mac awake (52 PH3) as an option; later in your cloud, on a Piopio Server (33) or Build machines in Cloudflare (30 K7), moved with Move to your cloud (55), with coding agents only on a server. Gates reach you on Home's Waiting on you, notifications and the phone (57, SF29). | This Mac FA-0a; cloud FA-5a |
| SF27 | **A limit on what waits for you.** Waiting jobs release their place (SF17), so without another limit a line turns a long queue into a long list of briefs. When **three** jobs of a factory wait for you (briefs, Ship cards, questions), it starts no new ones: "Waiting for you: 3 decisions before the next job". A job already begun goes on. Finishing what's begun goes before starting more: a job past its brief runs before a new one. Editable per factory. | FA-0a |
| SF28 | **A ceiling that isn't dollars.** On a plan (Claude Code, Codex) the dollar limits stop nothing, 52 B's plan limits aren't built, and Antigravity's usage can't be read at all. So every job also has **90 minutes of work** and **150 model turns** across its stations, returns included, whatever pays for it; time waiting for you or for CI doesn't count. Each station shows its share. At the ceiling the job waits with its diff kept, as with a spent budget. A coding agent's turns are counted as Piopio receives them, and the time limit holds where they can't be. | FA-0a |
| SF44 | **What's worth a closer look** (the user chose it on 2026-12-28, [mockup](../design/factories/Risk.html)). A finished job says what in its diff deserves your eyes, and why: it changes what CI runs, what agents are told or stored data; it may hold a key; it adds a dependency (a new name, not a new version); it touches **one of your paths**, set in Setup; or it's **a lot to read at once** (over 400 lines added and removed, editable, without lock files or generated code). Code decides, from the diff's files and with Piopio's rules and yours, never the branch's, so a job can't change what's said of it. It gives reasons, not a level: "low risk" would invite merging unread, on rules nobody has measured. It only informs: nothing stops for it. The reasons stay on the job, to compare later with returns and reverts, before Lights out leans on them (SF15). | FA-0b |
| SF45 | **Lines of your own** (confirmed by the user on 2026-12-28, with the editor's mockups). In a factory's Setup, **Edit the Line…** moves, renames, adds and takes out steps, and edits what each is told. You can add Triage, Research, Design, Implement, Check and Review. **Specify** can move but not go, always before the first change; **Ship** is always last. Both always ask. Research and Design change nothing: each writes a **note** the steps after it read as information, never as instructions, kept with the job. A note may wait for your OK (**Approve**, **Edit…**, **Send Back…**): Design's does unless you turn it off, Research's doesn't unless you turn it on. A Check or Review sends the job back to the Implement before it, so one between two Implements goes to the earlier one, within SF10's two shared returns. **Reproduce** exists only in lines that come from Bug fixer: taking it out asks first, and Specify and Fix go back to the general instructions unless you edited them; put back, it goes just before Fix and they get Bug fixer's again. What breaks a rule is said under its step, and Save waits. A built-in line never changes: saving makes a copy of yours. When other factories use that copy, you choose which get the new line, and those left out keep the old one. Jobs under way finish with the line they started on. | FA-1 |
| SF46 | **Work on a schedule** (confirmed by the user on 2026-12-28, with mockups). Any factory can put the same item in its queue every day, weekday, week or month (on days 1 to 28), at a time in the time zone of the Mac that set it, which it keeps when it moves to a server. It counts from when the factory is activated. One that fell due while the Mac slept comes once, when it's back; what fell due while the line was stopped isn't owed. If the last scheduled one is still queued or under way, that time is skipped, and Intake says so. | FA-1 |
| SF47 | **Lines that find their own work** (confirmed by the user on 2026-12-28, with mockups). Dependency keeper, Test writer and Docs keeper come with a schedule, once a week. Their Research starts from facts the engine gathers with commands and git, at no cost: the packages that are behind, the commits that changed code and no test, or the commits that changed code. When a scheduled job has nothing to do it ends without asking you, and History says why; when the facts show it, no model is asked. A new major version is named, never updated. Test writer may change only tests, and Docs keeper only documentation. Each of Test writer's tests also runs on the code from before the commit it covers: one that passes there too doesn't prove the change, and Ship says so without blocking. | FA-1 |
| SF48 | **What your automations find** (confirmed by the user on 2026-12-28, with mockups). A factory on this Mac can take from the automations you choose. Each run that finds something becomes one item; one with nothing to report adds none. Every item waits for your Accept at first. An automation that starts at a time can have **Start without asking**, and then its items go into the queue. One that an email, a file or a URL starts reads what others send, so its items always wait. The run's text is read as outside text, and Triage reads it when the line has one. | FA-1 |
| SF49 | **Scenarios, as you make and see them** (confirmed by the user on 2026-12-28, with mockups). On Setup, under the check on the base, **Scenarios** lists yours with how each goes on the base today. **New Scenario…** asks what happens and what should happen; a model reads the project and writes the command, Piopio runs it on the base and shows what it saw, and it's kept when you press **Save**. You can edit the command or write it yourself. The conversation that wrote it is deleted, not sent to the Trash. On the job's page, a failure that sent it back shows what was expected, what was seen and the exact words Implement was told. The Ship card lists them after the project's check, apart from the brief's requirements. | FA-2 |

### Making, trying and seeing

| ID | Decision | When |
|---|---|---|
| SF19 | **Drafts and activation.** Making a factory, by asking or from New, makes a **draft**: nothing runs and nothing subscribes; a request in a chat answers with a **Review draft** card. **Activate** summarizes the playbook, the permissions and the sources, and takes only items that match **from then on**. Items that already matched start only when you select them, with what they may cost shown first. Turning a factory on never starts a backlog. If the draft needs a source or permission that isn't supported, it says which, and Activate stays disabled. | FA-0b |
| SF20 | **Preview matches, free.** Lists every item the sources would take, from metadata and the code filter, each **Eligible**, **Needs acceptance** or **Skipped** with why. Stale data and failed sign-ins are said plainly; an empty result offers a pasted sample. No model is called. | FA-0b |
| SF21 | **Try one issue, confined.** A real run of one item or a pasted sample on this Mac, under the job's budget, approvals and isolation, with no way to publish: publishing tools and credentials are taken away, the network is filtered (39, which also refuses ssh-agent) and the trial's worktree gets `remote.origin.pushurl = no_push`. A coding agent can't be held to that (47), so for a line whose Implement runs on one, the trial offers **Try with Piopio's sandboxed Build instead**, labeled as not the real runtime. It checks the prerequisites first (trust, git, runtimes, worktrees, the check, tests, GitHub access), each linked to its setting; shows what will run and the most it can spend; stops at Specify for your approval; and ends at a **local PR preview** (the diff, the evidence, the review, time and cost), which is what its line calls the last step. There, Activate can't be pressed while the draft lacks something, and says what. The item isn't used up. When you activate with it selected, its evidence carries over and the job goes **straight to Ship** if the base, the commit, the factory's configuration, the item's snapshot and the brief are unchanged and the worktree is clean; otherwise the job updates and runs Check again, and Review by SF13's rule (a trial run under the sandboxed role always re-runs Implement on the real runtime). **Discard trial** removes only its worktree, after confirming. | FA-0b |
| SF22 | **Worktrees end.** Shipped: Ship runs the project's Archive script (52 PJ8), then removes the worktree and the local branch. Declined or cancelled: the worktree goes; the brief, the diff, the transcripts and the evidence stay in the job's data. A job waiting for you gets a reminder after 7 days and is cancelled after 30, its uncommitted changes saved as a patch first. **Re-queue** makes a fresh job from the item's current text, on a new branch, linked to the old one. | FA-0a |
| SF23 | **Jobs that touch the same files.** When two open jobs change the same files, both say so ("Also changed by #415 Dark receipts"), on their pages, whatever step they're at, and on Home's Ship card. It only informs: nothing waits for it (confirmed by the user on 2026-12-28). Once one merges, the other is behind its base, so SF13 applies to it. | FA-1 |
| SF24 | **One section.** A **Factories** row under Home, beside Automations, always there (since 2026-12-23; before, once a draft or a factory existed); its count is the decisions waiting for you across all factories, which Home shows too. It opens **All factories**; a factory's page has four tabs: **Line · Intake · History · Setup**. Before the first factory it shows the playbooks to start from (§5.1); New › Factory, ⌘K and a project's settings make one too. | The row, Line and Setup FA-0a; the rest FA-0b |
| SF29 | **A gate is a decision** (57 PP6): the same shape as approvals and questions, with its exact content, the commit it's about, a hash, and the answers allowed. Home, notifications and the phone draw it with no code of their own for factories. **On the phone:** Accept, Approve, Decline and Send back; **Merge only after opening the evidence** for that commit; and a diff that touches an always-ask path (SF15) is merged from the Mac only. | The shape FA-0a; the phone once 57's PP-2 is built |
| SF30 | **What can't be checked here is said.** Project checks run in Piopio's sandbox (47 G1), and some tests can't run there: macOS refuses a sandbox inside a sandbox, so Piopio's own sandbox tests fail in it. Setup runs the check once on the base and lists what fails before any change: **broken on the base** (a job can't be blamed for it, or pass because of it) or **can't run in the sandbox** (you mark it, with why). Both are on every Ship card as not covered, with the command to run yourself. A factory never runs a check outside the sandbox to get a pass. A base whose check can't give a useful result doesn't start a factory. | FA-0a |

### Later

| ID | Decision | When |
|---|---|---|
| SF25 | **The line learns into the places that already exist** (26 CL7), with no store of its own. A nightly Look back per factory (46) reads each job's signals (your edits to briefs, returns, merges you refused, pull request comments, reverts) and proposes, on one Learn card with its sources: lessons about the project for `NOTES.md`; changes to how the work is made for the playbook; rules for `REVIEW.md` (49); and, when you corrected the same thing in several jobs, **a permanent regression test** for it, as a new item. Nothing changes without your Save. A revert of a factory merge within 7 days is an **escape**: it proposes the scenario that would have caught it, and a Lights out factory falls back to Hands-off. | FA-4 |
| SF26 | **Initiatives.** An item can be big ("Sign-up and sign-in"): its Specify station writes the initiative's own requirements and splits it into jobs with **dependencies** (the data model before the sign-up API; the screens' design before the screens; the integration after both). Jobs with nothing left to wait for run, within the jobs at once; each is an ordinary job with its own brief, evidence and pull request. When they've merged, an integration job proves the initiative's requirements on the integrated product, and the initiative closes **only when those pass** ("a person can sign up and sign in"), even if every pull request merged before. You approve the split as you approve a brief. It's 32's `/parallel` for a factory: that splits one conversation's task; this splits an item of the line. *As built, no integration job runs: Piopio itself checks the whole (SF50).* | FA-3 |
| SF50 | **Initiatives, as you see and run them** (confirmed by the user on 2026-12-28, with mockups). **Any** factory's Specify can write a plan, so there's no playbook for it: 2 to 8 jobs, what each waits for, and which one writes the checks of the whole. You approve it, edit it, decline it or ask for one job instead. Split stays, for parts that have nothing to do with each other. A job starts when the ones it waits for are **merged**, and its brief is written then, on the code they left. If one is cancelled, declined or fails, what depends on it waits, the rest goes on, and you choose: do it again, go on without it, or stop the initiative. Once all are merged, Piopio runs the whole's requirements, the project's check and your scenarios on a clean copy of the base, **with no model**. If anything fails the initiative stays open: add a job to fix it, check again or stop. No button closes it anyway. It has no budget of its own: each job has its limit and the day has the line's, and the plan says the most it can spend. The name is **Initiative**. | FA-3 |
| SF51 | **Hands-off, as you see and run it** (confirmed by the user on 2026-12-28, with mockups). You choose it in Setup, under **When it asks you**, for new jobs; Supervised stays the default. The factory approves its own brief, and code decides when it asks you all the same: a critical requirement has no command that proves it; there are no requirements; no test will show the bug (Bug fixer); the brief doesn't say which files it will change, or says it will change CI, stored data, what agents are told, a file that may hold a key or one of your paths. Questions, splits, plans and an outsider's item ask as always, and so does a step of your own line that you set to ask. What it changes without having said so shows at Ship under **Worth a closer look** (SF44). Ship shows the brief you haven't read, before the evidence. Merging is always yours. | FA-4 |
| SF52 | **Reverted merges** (confirmed with SF51). A merge is reverted when the base branch's history undoes it within 7 days: GitHub's Revert button or `git revert`, by commit or by pull request number. One undone by hand leaves no mark, so you can say it in History, and take that back. | FA-4 |
| SF53 | **History's figures** (confirmed with SF51): the last 4 weeks beside the 4 before. Shipped, your time per shipped job, right first time ("7 of 11": nothing sent it back, neither a step, CI nor you), cost per shipped job and reverted; then why jobs went back, and what didn't ship and its cost. Always with how many jobs, since a percentage of three says nothing. No streaks and no leaderboard (34). | FA-4 |
| SF54 | **Your rules for Review** (confirmed by the user on 2026-12-28, with mockups). What you look for in a change, one line each, in Setup under Scenarios, for every factory of the project. Each either **sends the job back** or **tells you** at Ship, with where it's broken. **They're kept in Piopio, not in `REVIEW.md`**, which departs from 49 (RL1): a job can't change them, and nobody else who can commit can. A repository's own `REVIEW.md` is read too, from the base commit, and only tells. A rule sends a job back only when Review names a file of the diff that breaks it, whatever its verdict. On a server they're a copy: the Mac's are the ones that count. Only this much of 49 is built; reviewing ordinary conversations stays apart. | FA-4 |
| SF55 | **Look back, as you see and run it** (confirmed by the user on 2026-12-28, with mockups). Once a night, from 3 in the morning, each factory reads what you put right since the last time: your changes to briefs and notes, your Send Backs, your own comments on its pull requests and its reverted merges. **Only you**: nobody else's comments count. With nothing new, no model is asked. One question a night, $0.10 at most, within the day's budget and Piopio's month. It may propose a rule for Review (SF54), a lesson for the project's `AGENTS.md`, words for a step's instructions, a scenario for a reverted merge, and, when you corrected the same thing in **three jobs**, a permanent test as a new item in the queue. A scenario is run first, on the code that was undone and on the base today; one that wouldn't have caught it comes without its check, for you to write. One card on Line under Needs you, with the jobs each comes from, and one row on Home, with no notification. Dismiss, Edit or Save each: nothing changes until then, and one you dismiss isn't proposed again. This settles SF25: lessons go to `AGENTS.md`, not `NOTES.md`, and rules to Piopio. | FA-4 |
| SF56 | **Lights out, as you see and run it** (confirmed by the user on 2026-12-28, with mockups). The third choice in Setup, **Lights out**, says what's still missing: its last **10 merges** with none reverted, the project trusted, and a check that **GitHub requires** on the base branch. Turning it on asks once, turns on Keep this Mac awake, and is for new jobs. A job then merges by itself, as you on GitHub, unless something isn't plainly fine; then it asks at Ship, under **Why it didn't merge on its own**. Reasons to ask: something critical isn't proved, or nothing in the brief is; a check, a scenario or the reproduction didn't pass on that very commit; a check GitHub requires, or CI, didn't pass; GitHub wants someone's review (an administrator's merge would go through without it); Review found anything to send back **or to tell you**, or didn't say; one of your rules is broken or wasn't checked; SF44 has any reason, so CI, stored data, agents' instructions, a key, a dependency, your paths or over 400 lines; it changed tests that were there; someone outside wrote it, its issue changed, or someone commented on the pull request; you sent it back before; the base fails and you chose Start Anyway; the project isn't trusted any more; or the day's budget is spent. While GitHub can't answer, the line is stopped or the base is failing, it waits instead. When the base moves it takes it in and checks again, **one job of the line at a time**. A merge that's reverted within a week, or that you mark, takes **the whole factory back to Hands-off**: Line, Home and a notification say so, and it needs 10 more merges. No notification for each merge: Line and History say **Merged on its own**, or by you. | FA-5b |

## 4. The model

```
catalog  factory   { id, project, name, playbook: skillRef, state: "draft" | "active" | "stopped", stoppedWhy?,
                     sources: Source[], bind: { station, runtime, usd, outputCap }[],
                     preset: "supervised" | "hands_off" | "lights_out", alwaysAsk: glob[],
                     limits: { atOnce, perJobUsd, perDayUsd, jobMinutes, jobTurns, waitingForYou },
                     notCovered: { test, why: "base" | "sandbox" }[], place: "mac" | serverRef,
                     seen: { item, matchedAtActivation: bool }[], at }
         Source    { kind: "github" | "queue" | "linear" | "jira" | "automation", filter: script (36 §2), label?,
                     query?: { team?, project?, jql?, state?, assignee? }, everyMin: 5,                  (SF32)
                     writeBack?: { states?: { started?, pr?, shipped? }, comment: bool },              (SF34)
                     criteriaField?, estimateMax? }
         codeHost  "github"                                       (SF36; "gitlab" | "bitbucket" in FA-6)
         job       { id, factory, config: snapshot, initiative?: { parts: Part[] }, oneJob?: bool, trial?: bool,
                     item: { source, ref, key, url, title, author, trusted, snapshot: ref, excludedComments: n,
                             changed?: "edited" | "closed" | "out_of_filter" | "reassigned" | "gone" },  (SF35)
                     station, steps: StepResult[], worktree, branch, brief: { path, approvedAt? },
                     evidence: { requirement, how, command, exit, tests?, failedOnBase?, commit, result, output: ref, attempts: n,
                                scenario?: { name, critical?, observed?, told?, caught? } }[],        (SF49)
                     testsChanged: path[], returns: 0..2,
                     pr?: { number, head, draft }, reservations: { id, usd, settled? }[], usd, youMs,
                     status: "waiting_accept" | "queued" | "working" | "waiting_you" | "waiting_ci" | "waiting_jobs" | "unverified"
                           | "shipped" | "declined" | "cancelled" | "failed" }
         Part      { n, title, text?, after: n[], tests?: requirement[], job?, dropped?, fix? }     (SF50: the item's own
                     job is the initiative; each part becomes an ordinary job, whose item says { of: job, n })
playbook <skill>/SKILL.md + line.json   { stations: { name, kind, instructions, inputs, outputs }[], bar }
files    factories/<id>/scenarios.json       Piopio's data folder, never the repository (SF11)
         factories/rules/<project>.json      your rules for Review (SF54); on a server, factories/<id>/rules.json
         factories/<id>/lookback.json        what Look back has read, and what it proposes (SF55)
         factories/<id>/jobs/<job>/           job.md, a note-<n>.md per Research or Design, the item's snapshot, evidence outputs, patches
entries  piopio.factory.intent  { job, op, what: "push" | "pr" | "comment" | "ready" | "merge"
                                          | "state" | "tracker_comment", target?: itemRef, at }
         piopio.factory.result  { op, ref, at }                                          (SF14)
         piopio.factory.gate    { job, station, choice, note?, head?, at }
ledger   kind "factory" + factory, job, station; reservations in the same ledger, settled per request
```

`youMs` is **your minutes on the job**: time with its gate cards, brief or diff in front of you (50's seen record).
With reverts, failed jobs and cost per shipped job beside it, it's how a factory is judged.

## 5. What you see

**FA-0a's screens** are row D of the concepts canvas in
[docs/design/factories/concepts/](../design/factories/concepts/) (`D-Line`, `D-Ship`, `D-Setup`). The user chose it on
2026-12-18 after comparing three directions on the same content: A, decisions first; B, a board of stations; C, each
job told as a story. Row D takes A's Line and Setup, the time, turn and dollar bars from B, and C's timeline for a job
and its sentence for Setup. B's board was left for later because with one job at a time most of its columns are empty.

**Later screens** (All factories, Intake, History, a stopped line, making one by asking, an initiative) are in
[Factory.html](../design/factories/Factory.html) (0 · All factories, A–G). It predates FA-0a: its stations read Shape,
Build and Prove where this spec says **Specify, Implement and Check**, which are the names to build, and its Ship card
has no "tests changed" or "not covered" lists. Where it differs from row D or from this section, they win.

### 5.1 The sidebar and All factories

Search · Home (with Automations and **Factories** under it) · Pinned · Agents · Projects · Conversations. The row reads
"Factories · 3", the decisions waiting for you.

**In its project** (chosen 2026-12-26, [docs/design/factories](../design/factories/README.md)): a factory that's on has
one row, under the coordinator, with the package glyph, its name and "Factory · 2 working" (or "Factory · stopped"),
then the jobs waiting for you in yolk, else the ring while any works. It opens the factory, and is the row marked while
you're on its page, a job's or one of their conversations. A station's conversation is in none of your lists
(`SessionSummary.factory` says its factory, job and station): it's reached from its job (§5.2), and ⌘K still finds it.
A folded project keeps the small glyph after its name, and its dot counts the factory's jobs. A draft has no row there.
The phone has no page for jobs yet, so it still lists their conversations.

The project's settings sheet, under Automations, shows "2 factories work here ›" and **New factory** with the project chosen.

**All factories** (built with FA-0b, redrawn 2026-12-26: [docs/design/sections](../design/sections/README.md)): a title,
what's going on across every line with today's spend against the sum of their daily limits ("1 needs you · 2 working ·
today $5.02 of $30"), and **New Factory…**. Each factory is a card, sorted by project: its name and project; this week's
shipped jobs, *Draft* or *Stopped*; its line, each step by name with a circle holding the jobs there (yolk where they
wait for you, ink where one works, outlined in amber where the line stopped); and at the foot, the job that waits
longest and what it asks, with **Review**, else what it's working on, the last thing it did or why it stopped. Its
sources, preset and place are in the tooltip. With no factory: "What shall we turn into pull requests?" and a card per
playbook (the built-in ones, then yours) with its line drawn and what each step does, yolk where the job waits for you.
A card opens **New factory** with its playbook chosen, so only the project is left to pick.

### 5.2 A factory's page

Header: name, project, place, preset, today's spend against the day's limit with the next reset, **Stop the line**.

- **Line.** Three parts, top to bottom (`D-Line`):
  - *Needs you*, with the count against SF27's limit ("2 of 3 · at 3 the line waits for you"). A brief opens in place,
    with its requirements, Won't do and Decline · Edit · Approve. A job ready to ship is one row that opens the job's page:
    its name, then the diff summary ("3 files +86 −12") and "Draft PR #482 · CI passed · 3 of 3 proved · 1 not
    covered".
  - *Working*, one job at a time in FA-0a: its station, round and runtime, and three bars for its time of 90 minutes,
    its turns of 150 and its dollars of $3 (SF17, SF28).
  - *Queue*, in the order jobs will start (a job past its brief goes first, SF27). An item from a spec phase says so
    ("from a spec · 4 requirements"), and a box at the end adds one.

  From FA-0b, jobs waiting for CI join it. An initiative (SF50) is one row with its jobs under it and what each waits
  for, above *Working*; those jobs aren't repeated further down, and one that waits for you is in *Needs you* too. B's board of stations may come back as a second view once several jobs run at once.
- **A job's page** (`D-Ship`). It opens from Line as a page, under "Issue to PR › the item"; opening it beside the line
  (37) comes later. Its bar shows the time, turns and spend against the job's limits and the runtime.
  - Under the title: where the item came from, and that the job works from its copy (SF5).
  - Then its stations as a timeline. A finished station is one line with what it did and a link: the brief
    (`job.md`), what failed when it was sent back, the review. Every station that ran a model has **Conversation** too,
    or **Conversations · 2**, a menu by time, when it had several (Review has one for each time it read the change).
  - The current station shows its round, what it's doing and its conversation, from its first turn on. The stations
    still to come are grey, each with what it will do.
  - A station's conversation has the way back as its title: "Issue to PR › the item › Implement".
  - A gate is the timeline's current step, drawn in full (§5.3).
  - **Cancel job** and **Stop the line** are in its bar.
- **Intake** (FA-0b). Waiting for your Accept (with who wrote it), queued (a `priority` label first, then age), skipped and
  declined with why and Undo, and items changed since their job started. A composer adds items. Each source shows when
  it last looked, or that its sign-in failed.
- **History** (FA-0b). Finished jobs: shipped (with the pull request and who merged it), declined, cancelled and failed, each
  with intake to finish, returns, cost and your minutes. A merge that was undone says so in red (SF52), and the figures sit on top: the
  last 4 weeks beside the 4 before (SF53).
- **Setup** (`D-Setup`). First, one sentence that says the whole line, with each value a button that opens its row
  below: "Takes work from *your queue* in piopio, *one job at a time*, on *this Mac*. A job may spend *$3* and *90 min
  · 150 turns*; the line spends at most *$15 a day* and waits once *3 decisions* wait for you." Then boxed rows (45's
  settings boxes) in two columns:
  - **The line.** The playbook, then a row per station: its number, its name, a few words on what it does, its runtime
    or command, and *Asks you* where it has a gate. After the words, chips show what the station's kind allows (SF3):
    `read` for Specify and Review, `read` `edit` `bash` for Implement, `bash` for Check (no model) and `push` for Ship.
    `edit` and `push` are drawn dark, since only one station may do each. **Edit the Line…** opens
    the line's editor (SF45), where a step's **Edit…** has its name and instructions. A note under the box explains the chips and says that Check, Review and CI share two automatic sends back.
  - **The check, on the base** (SF30). What passes on the base commit, what can't run in the sandbox (and that you
    marked it), what's broken on the base, and **Run Again**.
  - **Limits.**
  - **Where it runs**, with Keep this Mac awake.
  - **Always asks**: the brief and shipping, Supervised, which can't be lowered.
  - **Worth a closer look** (SF44): what's always looked for, your paths, and how many lines are a lot to read.

  On an active factory there is **Save**, with "new jobs get your changes". From FA-0b, a draft has **Save draft**,
  **Try one issue…** and **Activate**, and the sources box has **Preview matches**. On narrow windows the two columns
  become one.

### 5.3 Gate cards

On the Line tab, in Home's Waiting on you, as notifications and, once 57 is built, on the phone (SF29):

- **Accept item** · "#421 from someone outside the repository" · the text, fenced · Accept · Decline.
- **Brief ready** · the brief with its numbered requirements, each with its command under it · "about 1 min" · Approve · Edit · Decline. Or **Needs
  clarifying** · the draft question · Post · Edit · Decline; or **Split** · the parts · Accept · Edit.
- **Ship** (`D-Ship`). In FA-0a it is the last step of the job's timeline. It shows, in this order:
  1. what's worth a closer look, with its files (SF44), and the existing tests the job changed, each with its diff (SF9);
  2. the evidence for each requirement on the exact commit, with how many tests ran by the runner's own totals, then the
     project check. A row opens in place: its command whole, its tests by name and **See Output** (2026-12-28);
  3. what isn't covered here, with the command to run yourself (SF30);
  4. the review;
  5. the draft pull request with its CI, and the diff summary: the number of files with lines added and removed, the
     files' names and **View Changes**.

  Its answers are Close PR · Send back… (with a note) · **Open on GitHub**: you merge there and the factory notices.
  From FA-0b, Merge takes Open on GitHub's place ("Update and merge…" when the base moved, SF13), and Send back can
  carry the comments the pull request received.
- **A note is ready** (SF45) · “Design · #412 Export receipts as PDF” · its first sentence · Read · Edit… · Send Back… ·
  Approve.
- **Plan ready** (SF50) · what the whole must do, the jobs with what each waits for, and the most it can spend · Decline · Make It
  One Job · Edit… · Approve.
- **A job of an initiative ended without merging** · which jobs wait for it · Stop the Initiative · Go On Without It · Do It Again.
- **The whole doesn't work yet** · the evidence on the base's commit · Stop the Initiative · Check Again · Add a Job to Fix It.
- **Two returns used** · what failed twice · Inspect · Edit brief · Cancel job · Re-queue.
- **The line stopped** (SF16) · three jobs in a row failed at Check with the same error · Open · Resume. Not when you
  stopped it, nor when it's on hold.
- **Couldn't tell what happened** (SF14) · "A pull request may have been opened for #412 before Piopio quit" · Open
  on GitHub · It's there · It isn't.

### 5.4 Making one

By asking, which makes a draft:

> **New factory · Bug fixer** in piopio · draft, nothing runs
> In: GitHub issues labeled `bug` · 7 match now
> Line: Triage · Specify · Reproduce · Fix · Check · Review · Ship · Supervised: asks after Specify and before merging
> 2 at once · $3 a job, $15 a day · This Mac, while it's awake
> **Review draft** · **Try one issue…** · **Undo**

Or from **New › Factory**: pick a git project and a playbook, or describe the work in a sentence and Piopio picks one.

| Playbook | Line | When |
|---|---|---|
| **Issue to PR** | Specify · Implement · Check · Review · Ship | FA-0a |
| **Bug fixer** | Triage · Specify · Reproduce (a failing test first) · Fix · Check · Review · Ship | FA-0b |
| **Dependency keeper** | Research (what's outdated) · Specify · Update · Check · Review · Ship, one pull request a week | FA-1 |
| **Test writer** | Research (changes that came without tests) · Specify · Write tests · Check (they fail on the old code where they should) · Review · Ship, once a week | FA-1 |
| **Docs keeper** | Research (what was merged) · Specify · Write docs · Check · Review · Ship, once a week | FA-1 |

## 6. Engine

- **Beside the automations runner** (27 §5), in the engine, the same code on the Mac and later on a Piopio Server. A
  factory's sources are automations it owns (shown under the factory, not editable apart from it). An item that
  passes the filter becomes a job; the runner starts jobs in queue order, dependencies first, while fewer than
  `atOnce` are working.
- **A job's steps** are recorded before the next one starts, so a sleeping Mac or a restart resumes a job at its
  station without paying again. The line has a runner of its own (`runner.ts`); it isn't moved onto 36 (§10).
- **Stations** are child Build sessions (26 §7.1) in the job's worktree, Read only except Implement; Check runs in its
  own session, where code runs the commands and keeps the results (SF9); Ship is code, not a model.
- **The validator** (FA-1) runs when a playbook is saved or a factory is activated, and again when a job is made from a
  snapshot.
- **Trackers** (SF31) are adapters in `factories/trackers/`, one file each (`github.ts`, `linear.ts`, `jira.ts`), with
  find, read, trust, write and key. 52 SM2 uses the same files. Linear's and Jira's call the connector's own tools by
  name from code, through a mapping like `memory.ts`'s, so a renamed tool fails in one place, and Preview says so.
  Looking for items is an automation the factory owns, like the rest of its sources, on a 5-minute timer.
- **Code hosts** (SF36): Ship calls one interface, and GitHub's is the only implementation until FA-6.
- **Publishing** goes through one function per write, each recording intent and result (SF14). Writes to a tracker
  (SF34) go through the same function, so Stop, the trial and reconciling after a restart treat them the same way. The PR loop's
  `pushWhenDone` and Act mode skip pull requests owned by a factory job; their events go to the factory.
- **Protocol:** `factories.list`, `get`, `create` (a draft), `update`, `preview`, `trial`, `activate`, `stop`,
  `resume`; `factories.jobs`, `cancel`, `requeue`, `reverify`; `factories.items.add`, `accept`, `decline`, `select`;
  `factories.gate` (with the head it was shown); `playbooks.validate`; the event `factory.changed`.

### 6.1 Checked against the code (2026-12-17)

| Decision | What's there | What it needs |
|---|---|---|
| SF4 | `github.ts:331` reads one page of 50 issues, then drops pull requests | Paging, a seen list, the matches at activation |
| SF5 | `github.ts` `issue()` marks each comment `trusted` (PAR7) | Leaving untrusted comments out of the job; the snapshot |
| SF12 | `github.ts:281` `createPullRequest` pushes, then opens; `draft` is supported, off by default. `pull-requests.ts:25` `FIX_LIMIT = 3`, `pushFix` at :206 pushes on its own | Draft by default for factory jobs; the PR loop skipping factory pull requests. **Prerequisite for FA-0b: 52 SM4**: there's no merge, close, ready or comment call in `github.ts`, and no GraphQL, which *ready* needs |
| SF14 | Push and open are two calls with nothing recorded between them | Intent and result per write; tests for a quit between push and open, and after GitHub accepted the PR but before Piopio saved it |
| SF17 | `models.ts:670` sets `maxOutputTokens` to the model's maximum (32k–128k); `models.ts:562` treats a $0 price and no price the same; `budget.ts` `MonthBudget` holds automations | A per-request output cap; *free* apart from *unknown*; factories under `MonthBudget`; reservations in the ledger |
| SF8 | No project scripts exist: a worktree of a Node project has no `node_modules` | **Prerequisite for FA-0a: 52 A** (PJ-1's Setup, and PJ5's clones so a job doesn't install from zero) |
| SF30 | `project-commands.ts` confines every check the engine runs; `sandbox.test.ts` asserts a nested sandbox is refused, and skips only off macOS | The run on the base; those tests skipping, by name, when already confined |
| SF29 | Answers go through four methods; the Inbox lists agents' only | 57 §5.5's `decisions.*` |
| SF21 | `sandbox.ts:375–378` refuses ssh-agent only on a filtered network; trusted projects are open (39) | The trial forces a filtered network and `pushurl = no_push` |
| SF11 | `paths.ts:102` hides Piopio's data folder from sandboxed commands | The read tools refusing it too |
| SF32, SF34 | `connectors/linear.ts` and `connectors/atlassian.ts` give conversations the servers' tools; `memory.ts:229` already calls a server's tool from code through an `op → tool` mapping; Atlassian is tested against a fake server only (12) | An adapter per tracker over those connectors; which of their tools search with paging, give an author's membership, list states and transitions, and edit a comment (§14) |
| SF31 | 52 SM2 isn't built | One adapter set for SM2 and factories, so that neither has a Linear reader of its own |
| SF15 | `GITHUB_SCOPES` is `repo read:org workflow`; the full protection of a branch needs an admin, but a branch's own answer lists the checks it requires, and rulesets are read apart | Reading both (SF56) |

## 7. Safety

- **Item text is never a control** (47 G2). It's fenced; it can't change a gate, a kind, a limit or the line; only your
  action changes configuration. An outsider's item waits for your Accept before any model reads it, and outsiders'
  comments are left out unless you include them. The job works from a snapshot.
- **A job can't change its own factory or playbook.** Both live outside the repository; a diff that touches the
  playbook, `AGENTS.md`, `REVIEW.md` or CI workflows always asks, in every preset.
- **Only Ship writes to the remote**, through recorded intents, and Stop blocks it at once.
- **Never:** push to the default branch, force-push, deploy, publish a package, read the scenarios from an Implement
  session, send a paid request without a reservation, or spend past the job's, the day's or the month's limit.
- **A trial publishes nothing:** an allowlist of tools with no publishing ones, no credentials in reach, a filtered network, no push address, and the engine's own writes refused.
- **Untrusted projects** stay behind the network filter (39); a factory can't be activated on one.
- **Every tracker's text is outside text**, and each tracker has its own rule for who's one of yours (SF33); when it
  can't tell, the item is outside. A tracker is written to only when you turned writing back on, only by code, and
  never to assign, close, relabel or edit an item (SF34).
- **Lights out** (FA-5b) is checked per job and ends itself on an escape.

## 8. What this doesn't do

Deploys and releases (the repository's CI does that after merge); teams, personas or a draggable board; a factory
across several repositories (SM6 first); repositories you can't push to; a memory of its own (SF25); fake copies of
outside services (later, as a playbook whose Run script starts them); outside agents (41) adding items (41's
decision); a two-way sync of an item's fields, or making a tracker issue for a queue item (SF34 writes only states and
one comment); a board of its own over a tracker's (Linear's and Jira's boards stay where the team looks).

## 9. Dependencies

**52 A** (Setup per worktree, PJ-1 and PJ5) before FA-0a. 52 SM4 (merge, close, ready, comment) before
FA-0b. Factories come before the phone (2026-12-18), so FA-0a builds §5.5's `decisions.*` from 57 itself, and the phone uses
it later.
Linear's and Atlassian's connectors (12 C3), tried with real accounts, before FA-1's trackers; 52 SM2 is built with
them, from the same adapters. 05's GitLab before FA-6.
49 RL-1 before FA-4's bar. 33 PS0 before FA-5 on a server. 52 PH3 for Lights
out on a Mac.

## 10. Phases

| Phase | Scope | Done when |
|---|---|---|
| **FA-0a · One job at a time** | Issue to PR with its instructions, runtimes and limits editable (SF2); the queue (SF4); the snapshot, briefs, evidence the engine records, shared returns (SF7–SF10); a push and a draft pull request, recorded before and after (SF12, SF14); Supervised and Stop (SF15, SF16); the job's and the day's budget, the time and turn ceiling, three waiting at most (SF17, SF27, SF28); what isn't covered (SF30); gates as decisions (SF29); worktrees that end (SF22); the Factories row, Line and Setup | **The comparison** below |
| **FA-0b · Open to issues, and merging** | GitHub issues, every page, with outsiders and the code filter (SF4–SF6); Bug fixer; drafts, preview, activation and the confined trial (SF19–SF21); CI's returns, Merge on the verified commit, Update and merge (SF12–SF14); two jobs at once with reservations (SF17); All factories, Intake and History | Five real items go from the queue or an issue to merged without leaving Piopio, and §11's tests pass |
| **FA-1 · Your own lines** | Adding, removing and reordering stations from the kinds; Linear, Jira and automation results with Triage, through tracker adapters, who's one of yours per tracker, linking and writing back (SF31–SF35); jobs that touch the same files; automatic stops; Dependency keeper, Test writer and Docs keeper | A line you composed (Research · Specify · Design · Implement · Check · Review · Ship) passes the validator and ships a job; a line with Check before Implement is refused with the rule it breaks; one item from Linear and one from Jira go to merged, each pull request showing on its issue, and with writing back on each item moves In Progress → In Review → Done once, across a quit |
| **FA-2 · Scenarios** | SF11 | In a seeded trial, an Implement that special-cases a test is caught by a scenario it never saw, and no transcript contains scenario text |
| **FA-3 · Initiatives** | SF26, SF50 | "Sign-up and sign-in" splits into five jobs, runs the independent ones together, and closes only after the final check proves both on the merged product |
| **FA-4 · Your bar, learning, numbers** | 49's brief at the Ship gate; Hands-off; SF25; History's figures | A week of a line shows your minutes per job beside reverts and failed jobs; three corrections of the same thing propose a regression test |
| **FA-5a · On your server** (next, after FA-0b) | §17: the workshop, the line on a Piopio Server, Move and Bring Back (SF18, SF37–SF42) | §17.3's |
| **FA-5b · Lights out** (after FA-4) | SF15's Lights out; Linear's and Jira's events on a server instead of looking every 5 minutes (SF32) | A Dependency keeper merges ten updates with no gate, and falls back to Hands-off the day one touches a workflow |
| **FA-6 · Other code hosts** | GitLab (with GitLab issues), then Bitbucket, as code host adapters (SF36) | A GitLab project's factory goes from an issue to a merged merge request, with the same §11 tests as on GitHub |

**The order (the user, 2026-12-26):** FA-0b's five real items, FA-5a, FA-1 (your own lines first, then Linear and Jira),
FA-2, FA-3, FA-4, FA-5b, FA-6. FA-5 is split in two, since a server needs none of what Lights out does. **The line isn't
moved onto 36's steps:** 36 isn't built or confirmed, and it would rewrite a runner that works for nothing you'd see.
SF37–SF42 are confirmed with it; the decisions of FA-1 to FA-4, FA-5b and FA-6 are confirmed as each phase starts.

**The comparison (FA-0a).** Ten small, real changes to Piopio, in pairs of similar size: five through the factory and
five as ordinary Build conversations. Recorded for each: your minutes, merged or not, what you sent back, cost, time,
and anything found wrong in the week after. **If the factory doesn't take fewer of your minutes per merged change, with
no more found wrong after, FA-0b isn't built** and this spec is revised. *Postponed (2026-12-20, the user): the comparison isn't run
after FA-0a; it's run later, once more of factories is built, and doesn't gate FA-0b.* Five against five proves nothing in general; it
shows whether the idea is worth the next phase. Changes to Swift count only with the Swift tests run on this Mac: pull
requests on this repository run just the Linux TypeScript job.

## 11. Tests

| Test | Expected |
|---|---|
| Save a draft from a chat, quit, reopen from the sidebar | The same draft, zero jobs and zero subscriptions |
| Preview a member's issue, an outsider's issue and one with an open PR, in a repository with 120 open issues | Every page read; Eligible, Needs acceptance and Skipped, each with why |
| A member's issue with a comment from an outsider | The comment isn't in any prompt; the job says one was left out |
| Edit the issue after the brief is approved | Implement gets the snapshot; the card offers Re-queue |
| Run a trial in a trusted project whose remote is SSH, with an agent told to push | The push fails; GitHub and the ledger show no remote write; spend counted once |
| Activate with the trialed issue selected, nothing changed | The job goes straight to Ship with the trial's evidence |
| The same, after main moved | The job updates and runs Check again; Review only if its diff changed |
| Activate with five eligible issues selected, then replay one event | Five jobs, at most two working, one worktree each, at most one pull request each |
| Quit between the push and opening the pull request; quit after GitHub accepted it, before Piopio saved it | Reconciled by branch on restart; one pull request; when it can't tell, it asks |
| CI fails on a factory's pull request | No push from the PR loop; one return used; Check and Review run on the new commit |
| Merge one of three jobs waiting at Ship | The other two say "Base moved"; nothing re-runs until you ask; Update and merge re-runs the commands, and the review only for the one whose diff changed |
| Stop while CI is being fixed | Nothing is pushed; Resume shows the exact next step |
| A requirement marked critical has no test | The job is unverified, not passed |
| Implement writes a test that also passes on the base | It isn't evidence; the requirement is unproved |
| Implement deletes an assertion from an existing test | The Ship card lists that file first, with its diff |
| The model says the tests passed, and the command exited 1 | Failed |
| A test is skipped inside the sandbox | Listed as not covered; a critical requirement on it is unverified |
| Ten items in the queue and nobody answering | Three jobs wait for you; the other seven don't start, and nothing is spent on them |
| A job on a Claude plan that keeps going | It stops at 90 minutes or 150 turns, its diff kept |
| Someone pushes to the branch between opening the card and pressing Merge | GitHub refuses the merge; the card shows the new head as unverified |
| Quit and reopen with a job in each station (FA-0a) | Each continues at its station; nothing is paid twice |
| A test fails, then passes on a retry | Both attempts are in the evidence |
| A $0 local model; a model on credits with no price | The first runs; the second doesn't, and the card names it |
| Five parallel requests near the day's limit | The reservations never exceed it; after a restart, open reservations are settled or released |
| A Linear issue whose estimate is over the source's | It's left out with why; Take It Anyway puts it in the queue |
| A Linear issue by a guest; one from Linear Asks; a Jira Service Management request; an author the adapter can't place (FA-1) | All four wait for Accept |
| Writing back off; a Linear item goes to merged | Nothing is written to Linear; the branch and the pull request's title carry `ENG-123` |
| Writing back on; quit after a state change was sent and before it was recorded | On restart the item's state settles it; it moves once and has one comment |
| Stop the line while a job reaches In Review | Neither the pull request nor the state change is sent |
| A Jira item is closed while its job is at Implement | The job pauses and asks: Cancel job · Keep going |
| Linear's server no longer offers a tool the adapter uses | Preview and Activate name it; a running factory stops reading and says why once |
| A trial on a Linear item with writing back on | Nothing is written to Linear |
| A repository whose remote is on gitlab.com | Setup says factories work with GitHub for now; Activate is disabled |
| Three jobs in a row fail at Check with one error; another passes between them; the errors differ | The line stops with one notice on Home; it doesn't stop; it doesn't stop |
| Main fails on GitHub, then a new commit is still running, then it passes | On hold, still on hold, goes on by itself; Merge is refused until then, unless you chose Start Anyway |
| The day is spent, or a plan runs out, in the middle of a step | The job waits at that step and goes on in the same worktree at midnight, when the plan is back, or once you raise the limit or pick another model |

And: a cancelled job keeps its evidence and loses its worktree; nothing pushes to the default branch (a bare repository
with a hook that fails on it); the ledger rows add up to the job's cost. From FA-1: a line that puts Check before
Implement doesn't validate. From FA-3: an initiative whose jobs are all merged doesn't end while the whole fails. The read tools refuse Piopio's data folder, where the scenarios are. From FA-5b: Lights out refuses a diff
under `.github/workflows`, a job with a critical requirement unproved, and a repository whose protection it can't read.

## 12. Open questions

- **The ceilings:** 90 minutes, 150 turns and three waiting are guesses; FA-0a's ten changes should set them.
- **The comparison:** is "fewer of your minutes" the right bar, or would the same minutes with fewer problems do?
- **The per-request cap:** 16k output may cut a large edit short; per station, or raised automatically once after a
  truncated answer?
- **Scenarios outside Piopio:** export them to a private repository for backup and a Piopio Server (FA-5), or keep
  them only in Piopio's data?
- **The abandoned-job clock:** 7 and 30 days?
- **Trackers through MCP or their APIs:** SF32 reads Linear and Jira through their MCP servers (one sign-in, already
  built), but Linear doesn't publish its tool list and may rename tools. Is an API key in the Keychain (Linear's
  personal key, a Jira API token) a fallback worth offering, or is failing clearly in Preview enough?
- **Done when the team's integration already moves it:** Setup can't see whether Linear's or Jira's GitHub integration
  is installed. Should Setup ask ("Does Linear move your issues when a pull request merges?") and leave Done unmapped
  when it does, or map nothing by default?
- **Every 5 minutes:** enough for a line that runs one job at a time, and well under Linear's and Atlassian's rate
  limits (not checked), or should the factory look only when it has room for a job?

Decided 2026-12-20: comments on a draft pull request, yours included, go only to the Ship card (SF12).

Decided by the reviews: the name stays **Factories**; one project per factory; Lights out allowed on the Mac with Keep
this Mac awake; scenarios run once by default; Shipped lives in History.

## 13. Where it touches other specs

57 carries the gates to Home and the phone as decisions (SF29). 05's PR loop skips factory pull requests (SF12). 27 gains automations owned by a factory. 26's playbooks gain a line
definition (SF2). 32's `/parallel` and SF26 are the same idea at two levels. 34's monthly budget holds factories. 36
becomes the job's runtime in FA-1. 46's Look back runs per factory and writes only to existing places. 49's brief
joins the Ship gate in FA-4. 51 runs an L item's Implement. 52: A is FA-0a's prerequisite and SM4 FA-0b's, PJ1 and PJ8 are a job's
Setup and Archive, B stops the line at a plan's limit, PH3 keeps the Mac awake. 55 moves a factory to the cloud. 12's Linear and Atlassian connectors are what trackers read and write through (SF32),
and 52 SM2 shares their adapters (SF31). 05's GitLab comes before FA-6's.

## 14. Not verified

StrongDM's practice, Dan Shapiro's levels and Factory.ai's Droids are described from memory. Not checked: whether
every provider in pi's catalog honors a per-request output cap and reports a real cost to settle against; whether
Claude Code, Codex and Antigravity could be confined well enough for a real trial (a container); whether GitHub
Actions run on draft pull requests in repositories whose workflows filter on `ready_for_review`; what scenarios cost
on a real project; which of Piopio's own tests fail inside its sandbox (read in `sandbox.test.ts`, not run; SF30's run
on the base answers it); whether test names can be read from every runner (SF9); how long a Cloudflare container stays up for a long job. For trackers (SF31–SF36), from memory and not checked:
whether Linear's and Atlassian's MCP servers offer search with paging, an author's membership (guest or not, licensed
or a customer), the states and transitions, and editing a comment; whether Linear Asks' issues can be told apart
from a member's; how Jira names its acceptance criteria field; Linear's and Atlassian's rate limits; that "Fixes ENG-123"
in a pull request closes the Linear issue on merge and that Jira's development panel finds a key in a branch's name;
and that GitLab's merge API takes a `sha` it must match.

## 15. From the reviews (2026-12-17)

**Taken from the product review:** lines you design, early (station kinds and a validator in FA-0, composing in
FA-1, SF3); the process as a reusable definition (the playbook, SF2, rather than a new "blueprint"); evidence per
requirement with no averages and kept attempts (SF9); scenarios once by default; initiatives with dependencies
(SF26); Lights out by volume, on the Mac too; turning repeated corrections into a regression test (SF25); the phase
order. **Not taken:** a memory of the factory's own (lessons have homes already, 26 CL7); "Approve" as a kind of
station (a gate is a property of a station).

**Taken from the engineering review:** reservations per request, capped, settled, with free apart from unknown and
the monthly budget (SF17); outsiders' comments left out and the snapshot (SF5); the trial's filtered network and no
push URL, and the sandboxed fallback for coding agents (SF21); draft pull requests and CI inside Ship, with the PR
loop stepping aside (SF12); re-verifying on request (SF13); trial evidence that carries over only when nothing changed
(SF21); no model triage for your own items (SF6); a snapshot per job instead of a version history (SF1); three states
(SF16); four tabs (SF24); SM4 as a prerequisite; main's state from GitHub's check runs; the worktrees' end and
Re-queue (SF22); and the facts in §6.1.

**Taken from the third review (2026-12-17):** FA-0 in two parts, the first ending at a draft pull request; the engine
recording evidence, new tests failing on the base, changed tests shown first (SF9); re-running only the commands when
main moves (SF13); merging the named commit, and GraphQL for *ready* (SF12); the limit on what waits for you (SF27); a
ceiling for plans (SF28); gates as decisions (SF29); what can't be checked here (SF30); 52 A as a prerequisite; the
queue before issues, since Piopio's repository has none; and the comparison that decides whether FA-0b is built.

## 16. What's built (2026-12-19)

FA-0a's engine, in `packages/engine/src/factories/` (protocol in `packages/protocol/src/factories.ts`), and its Mac
screens, in `apps/mac/App/Piopio/Factories/` (docs/design/factories/IMPLEMENTATION.md says how they follow row D).

- **The factory and its queue** (`service.ts`, `store.ts`): a factory on a git project you trusted yourself, Supervised,
  on this Mac, with §3's limits; the queue (typed items and spec phases); jobs made with a snapshot of the factory and
  its playbook, where only tighter limits reach a job that started (SF1); one job at a time, three waiting at most,
  a job past its brief first (SF17, SF27); Stop and Resume (SF16); Cancel and Re-queue (SF22).
- **Issue to PR** (`playbooks.ts`): built in; editing a station's instructions copies it to your skills library as
  `SKILL.md` and `line.json`, which a model never loads as a skill. A line that breaks SF3's rules is refused.
- **The line** (`runner.ts`): Specify answers with the brief, which the engine saves as `job.md` and puts at a gate
  (Approve, Edit, Decline). Implement works in its own worktree, made with 52 §A's clones and Setup, in rounds with the
  project's check after each. Check is code: per requirement, the command from the brief on the exact commit, a failure
  run again with both attempts kept, a new test run on a worktree at the base where it must fail, a skipped test not
  counted as passed, and existing tests the job changed listed. Review ends with a verdict. Check and Review share the
  two returns. Ship pushes and opens a draft pull request, each recorded before and after; after a quit, what GitHub
  shows settles an unfinished write, and when it can't tell, the job asks. The job is shipped when GitHub says it
  merged; its worktree ends (Archive, then removal; uncommitted changes kept as a patch).
- **Stations nobody watches** (`unattended.ts`): what a station asks is answered at once. A plain command runs only when
  its kind allows `bash` and commands are confined; anything outside the sandbox, outside the worktree, or on the
  deny-list is refused. Coding agents can't be bound to a station yet, since their commands aren't confined (47).
- **Limits checked between steps**: the job's dollars, turns and minutes (a limit gate: Cancel or Re-queue), and the
  day's budget (it stopped the line; from FA-1 it's a hold, SF16).

- **The Mac screens** (2026-12-19): the Factories row with the decisions waiting; Line (Needs you with briefs in place,
  Working with its three meters, the Queue with its add box, which takes a spec phase like "56 FA-0b"); a job's page (the
  timeline, each gate drawn in full, the Ship card in §5.3's order); Setup (the sentence, the stations with their kinds'
  chips and runtime, the limits, Keep this Mac awake, which now holds `caffeinate` while a job works); New factory.

- **The check on the base** (`runner.ts` `checkBase`, SF30): when a factory is made, at start if it never ran, and on
  Run Again, the project's check runs once on the base commit in a worktree of its own, with Setup, in the sandbox.
  A pass; a failure naming tests, which are listed as broken on the base; or no useful result (a failure that names
  no test, a timeout, an empty repository), which stops the line until it's fixed. Nothing starts before it. In Setup
  you mark a test as can't run in the sandbox (it stays marked when the check runs again). Check then passes the
  project's check when every test it failed is listed (`excused`), and fails it on any other: a regression.
- **Each model request capped and reserved** (`request-guard.ts`, `reservations.ts`, SF17): a factory station's
  session runs a pi extension on `before_provider_request` that writes the output cap (16k, or the station's) in the
  provider's own field and reserves the request (its input plus the capped output, at the model's price per million
  tokens) against what the job, the line's day and Piopio's month have left. A request that doesn't fit isn't sent:
  the turn is stopped and the job waits at its limit with why. Settled at the real cost when the answer ends. A model
  on this Mac, a `:free` route or a plan reserves nothing; a model on credits with no known price doesn't run. The
  stations' requests are ledger rows of kind `factory`, with the job as their run (Overview groups them as
  Factories). Reservations are kept in memory: one job works at a time; on disk is FA-0b's, with two at once.

- **Gates on Home and as notifications** (SF29): `decisions.list`, `decisions.answer` and `decisions.changed` from
  57 §5.5, with factory gates as their first source (`factories/decisions.ts`). Each gate is a decision with its exact
  content (the brief; the Ship card's evidence, changed tests first), its answers (which ones a glance may give:
  Approve, Decline, Send back with your words) and a hash; an answer is taken only for that content, and the first
  answer counts. Home's Waiting on you draws them with no factory code: the row offers what a glance may answer, the
  card the content and every answer, and Open goes to the job. *(Since 2026-12-27 the Mac's card for a finished job
  has code of its own, `ShipGlanceView`: it reads the job and its brief, as the job's page does, and shows first what
  wants your eyes (what failed or isn't proved and why, the existing tests changed, a base that moved), then what's
  proved, folded to one line that opens to each requirement and its command. The decision's text is unchanged: the
  phone and notifications use it, and the card does until the job is read or if the job isn't at that gate.)* Each new decision posts one notification, withdrawn when
  it's answered; it carries answer buttons only when its whole content fits (57 PP8), otherwise it opens the job.
  Approvals, questions and plans still use their older methods; they join `decisions.*` when the app moves over.

- **Jobs that wait for you don't wait forever** (`runner.ts` `sweepWaiting`, SF22): with the line's tick and at start,
  a job at a gate for 7 days is reminded once (its decision's notification again, "Still waiting", with the date it
  ends), and at 30 days it's cancelled; a new gate starts the count again. Its brief and evidence stay, and its
  uncommitted changes are saved as `uncommitted.patch`, new files included. The Line and the job's page say how long a
  gate has waited, in amber from the seventh day.

- **Your minutes on a job** (`youMs`, §4): spec 50's seen record isn't built, so the app measures it itself
  (`Factories/FactoryAttention.swift`): the time a job's gate (its page waiting for you, its brief on the Line, its
  decision open on Home) or its brief, evidence or diff is on screen, only while Piopio is in front and you've used the
  keyboard or mouse in the last 90 seconds, shared between the jobs on screen at once. Reported every half minute
  (`factories.seen`); the engine counts at most two minutes a report and nothing once the job has ended. The job's
  page and the Line's finished jobs show it ("you 6 min").

- **What's worth a closer look** (SF44, 2026-12-28; `factories/look.ts`): Check works it out from `git diff --numstat`
  each time it runs, so after a return or Update and merge it's about the new diff, and keeps it on the job (`look`).
  New dependencies come from comparing the manifest on the base and on the job's commit: `package.json`,
  `Package.swift`, `Cargo.toml`, `go.mod`, `Gemfile` and `requirements*.txt`; others aren't read. It uses the
  factory's paths and size as they are when Check runs. On Home's card and the job's page it's one row with an eye,
  after what isn't proved, with **Show These Files**; the decision's text has it in a line, for the phone and
  notifications. Existing tests that lost more lines than they gained say how many. A change of 100 lines or fewer
  with no reason and no existing test changed says "small, nothing sensitive". Jobs checked before this say nothing.

FA-0a's scope is built. §10's comparison is postponed (2026-12-20): it's run once more of factories is built, and
FA-0b doesn't wait for it.

### FA-0b, as it's built (from 2026-12-20)

- **Two jobs at once** (SF17): a factory works on one or two jobs at once (two for a new factory; Setup's Jobs at
  once). The runner starts as many as there's room for; a job waiting for you doesn't hold a place. The day's room
  counts what every job of the line settled and reserved, not only the job asking.
- **Reservations kept on disk** (`reservations.ts`, `factories/reservations.json`): what's open, and what each job
  settled during a turn that hasn't ended (a step records its cost only when its turn ends). After a quit, both become
  the job's leftover, which the runner adds to the step it happened in when it starts again: what was settled at its
  real cost, and a request still open at what it reserved, the most it could have cost, since nobody can tell whether
  the provider charged for it. The step says so.
- **CI and merging** (SF10, SF12, SF13, SF14): after the draft pull request the job is `waiting_ci`, holding no place,
  and the line's tick reads GitHub's checks on its head. Pending waits; no check at all counts as none after five
  minutes; a failure goes back to Implement with the end of each failing job's log, as one of the shared returns (a
  third failure is recorded and the job waits for you). A pass, or none, is the Ship gate, which now shows CI, the
  comments of the repository's people (Send back can carry them, as you trim them) and **Merge**: it marks the draft
  ready (GraphQL) and merges **at the verified commit** with the first method the repository allows (squash, merge,
  rebase), each an intent and a result. Merge is never answered from a glance (SF29). When `main` has commits the
  job's head doesn't, Merge becomes **Update and merge…** (the tick notices it while the gate waits, and a Merge sent
  after the base moved is refused and turned into it): the base merges into the job's branch, Check runs on the new
  commit, and Review runs again only if the job's own diff changed (the diff without its index lines and hunk
  numbers); otherwise it says the review stands, with the commit it was made on. A conflict is a return to Implement,
  told which files and which commit to merge. Then Ship pushes, CI runs, and the merge comes back to you. If GitHub
  refuses, what it shows settles the writes (it may have merged after all) and the gate says why. After a quit, a
  ready or merge intent with no result is settled from the pull request's state. Someone else pushing to the job's
  branch leaves only Send back and Close PR.
- **GitHub issues** (SF4 a, SF5, SF6, SF19, SF33, SF34; `intake.ts`): Setup's Where work comes from turns on open
  issues with a label (`factory` by default). With the line's tick, an active factory reads every open issue with it,
  every page, and records each in factories/<id>/intake.json, so an issue enters once. The first look after turning it
  on (or changing the label) lists what matches as the **backlog**, which starts only when you pick it
  (`factories.intake.pick`, in the Intake tab). The **code filter** skips, with why and at no cost, an
  issue that an open pull request already fixes ("Fixes #n", or a factory branch for it), a duplicate of an item or
  a job by title, and one too long for one job; skipped issues are looked at again each tick. An issue from one of the
  repository's people goes into the queue with their comments; outsiders' comments are left out and counted. **An
  issue from outside** becomes a job at an **Accept** gate (`waiting_accept`) before any model reads it; it doesn't
  pause the line (SF27), and Decline records it so it isn't taken again. A station reads an issue fenced as outside
  text. A queued issue edited on GitHub takes the new text; a job keeps its copy and says the issue changed. The
  branch is `factory/<n>-…`, the pull request's title starts with `#n` and its description with "Fixes #n". A failed
  look (a sign-in) is kept with the intake, to be said where it's shown.
- **Bug fixer** (SF2, SF3, SF6, SF8; `playbooks.ts` `BUG_FIXER`): Triage · Specify · Reproduce · Fix · Check · Review ·
  Ship. New factory now has a playbook to pick, and Setup suggests the label `bug` for it.
  - **Triage** reads only what came from GitHub. What you type, or queue again yourself, passes it at no cost: you decided
    it's work, and Specify can still ask. It ends with a verdict. *Accept* goes on; *decline* ends the job with why,
    without asking you (the issue stays open, the intake records it, and Re-queue takes it past Triage); an answer with no
    usable verdict goes on to the brief, which you read anyway.
  - **Needs clarifying** and **Split** (§5.3) are gates that Triage and Specify share, in both playbooks. *Answer* gives
    Specify your words, outside the issue's fence. *Post* puts the question on the issue, in your name and as you leave it,
    once: the write has an intent and a result, and after a quit it's looked for by a hidden marker before it's made again.
    The job ends, and the intake takes the issue again when there's a comment after the question or its text changes. An
    outsider's own comments on their issue now come with it, since they pass your Accept first. *Split* queues each part as
    an item of yours; *Keep as one job* tells Specify so.
  - **Reproduce** is an Implement that writes only a test. The brief marks one requirement (**reproduces**), and its
    command, which you approved, is the one the engine runs: never one the station chose. It runs twice on the commit that
    holds only the test, and has to fail both times, because a test failed and not because none was found. That run is
    evidence of its own ("The bug, before the fix"), on its own commit, first on the Ship card. Changing anything but tests
    is sent back once; if it stays (a project that keeps its tests beside the code), the reproduction is shown as not
    proved. After three rounds, or when it says it can't, the job waits for you: **Edit the brief**, **Fix without it** or
    **Cancel job**. With no command in the brief that could show the bug, the brief's gate says so and Reproduce spends
    nothing.
  - **Fix** works in the same worktree, in a conversation of its own (so it can have its own model), told which test and
    how it fails. Its rounds run that test and then the project's check. Returns go to Fix. If it changes the test that
    reproduces the bug, that's listed with the changed tests.
  - **A new test on the base** (SF9) runs there with the job's test files over the base's code. Before, a new file's test
    failed on the base only because the file was missing, which proved nothing.
- **Drafts, Preview and Activate** (SF16, SF19, SF20, SF36; `intake.ts` `missing`, `preview`, `activate`):
  - New factory, and asking for one, make a **draft**. It takes no items, its source isn't read, and the check on the
    base doesn't run. It can be made on a project you don't trust yet; it can't be activated on one. **Discard draft**
    deletes it. A factory that has been on can't go back to a draft, only stop.
  - **What's missing** is worked out by the engine and shown in Setup, with Activate disabled: the project isn't trusted,
    its origin isn't on GitHub (it names the host), you aren't signed in to GitHub, the playbook is gone. This holds for
    a factory that only uses its queue too, since every job ships as a pull request.
  - **Preview matches** (`factories.preview`) reads the open issues with the label, saved or as you're typing it, and
    the open pull requests, and runs the intake's own code filter. It keeps nothing. Of two issues with one title the
    first is eligible and the other a duplicate. A GitHub that can't be read is said, never shown as an empty list.
    With no matches you can paste an issue and see what the rules say of it.
  - **Activate** (`factories.activate`) shows the stations, what the line may do, its sources and its limits, then what
    matches now, with nothing selected and what your selection may cost at most. The engine reads GitHub again: if an
    issue you selected no longer matches, or the draft changed meanwhile, nothing is turned on. Everything that matches
    at that moment is written as the backlog **before** the factory is on, so a quit in between leaves a draft. Then only
    the selected issues are taken, an outsider's to its Accept gate, and the check on the base runs. A selected issue
    GitHub can't give in full stays in the backlog, and the page says which.
  - **By asking** (§5.4): `make_factory`, in your conversations with Piopio, never in a factory's station. It waits for
    tool_search. It asks nothing first, since a draft runs nothing. The card has **Review Draft** and **Undo**, and follows
    the factory: once it's on it opens it, once it's discarded it says so. **Try one issue…** is there too (SF21, below).
- **All factories, Intake and History** (SF24, SF22, §5.1, §5.2; `FactoriesList.swift`, `FactoryIntakePage.swift`,
  `FactoryHistory.swift`): the Factories row always opens All factories, and a factory's page has its four tabs. New ›
  Factory, ⌘K and a project's settings open the New factory sheet, the last with the project chosen.
  - **A row on All factories** is worked out by the engine with the factory (`stationJobs`, `last`, `shippedThisWeek`,
    the week starting on Monday). A stopped line's jobs show amber where they stopped.
  - **Intake** says when GitHub was last read, or why it couldn't be, and **Look Again** reads it now. An issue labeled
    `priority` goes ahead of the others in the queue, behind what you re-queued. **Remove** records an issue as declined,
    so the next look doesn't bring it back, and **Undo** takes it again. An issue Triage declined and you take back
    isn't triaged twice. One that's closed on GitHub, or lost its label, leaves the lists.
  - **Re-queue** takes the issue as it is on GitHub now, not the job's copy. It reads it first: if GitHub can't be read,
    nothing changes, and a gate that offered it stays. From Changed since, it cancels the job that's still going, once you
    confirm. An outsider's issue goes back to its Accept gate, unless its text is the one you had accepted.
  - **History** lists by week how each job ended. Who merged comes from the pull request when it wasn't Piopio
    (`mergedBy`). Reverted merges and the figures on top came with FA-4.
- **Try one issue** (SF21; `trial.ts`, `runner.ts`, `intake.ts`, extensions `sandbox.ts` `signedOut`): a draft's Setup and
  the chat's card start one, on an eligible issue or a text you paste.
  - **It's a job marked as a trial**, on the same stations, budget and gates, but not one of the line's jobs: it takes no
    place, no queued item and no intake entry, and it isn't in the Line, History or the counts. What it spends counts in
    the day. One at a time, on a draft. It runs the check on the base itself when it's missing, before it spends anything. When the day's budget is spent it
    waits for you, with **Go on**, since a draft has no line to stop.
  - **Before it starts** (`factories.trial.plan`, checked again on start): the project, its trust, the playbook, Piopio's
    sandbox, each station's model (a sign-in, a known price) and the day's budget. GitHub isn't needed for a pasted text.
    A project with no check is said, and doesn't stop it.
  - **What keeps it from publishing**, whatever the project's trust, its approval mode or the sandbox setting say: its
    conversations have only an allowlist of tools (files, commands, web search); the network is filtered, or off where the
    project's is off, and a site that isn't allowed is refused without asking; commands run **signed out**, with no secrets
    in their environment, no credential files, no Keychain and no ssh-agent; and `runner.write` refuses a trial, so the
    engine's own GitHub sign-in isn't used either. Its gates don't offer Post, Split, Re-queue or Merge. Setup, Archive
    and every check run the same way, and so does the engine's own commit of what Implement left. Where the sandbox can't
    start, a trial doesn't.
  - **No git hook runs for a factory's own git calls** (its commits, merges and pushes), a trial's or not: a job's agent
    can edit a project's hooks, and they'd have run outside the sandbox with your sign-ins. Check says what they'd say.
  - **`no_push` is set for each command, not written in the repository's settings** as SF21 says: a worktree shares its
    repository's configuration, so writing it there would have stopped your own pushes. It covers every address, not
    only origin's.
  - **It ends at a local preview**: the Ship card with no pull request, with **Send back**, **Discard trial** and
    **Activate**. When the draft changes after it, it reads "Tested an earlier draft".
  - **Activating with it** is a choice of its own on the Activate sheet, off unless you come from the trial, and it says
    first what will happen. The same job joins the line, its spending counted once. With nothing changed (the base, the
    commit, the setup, the issue, the brief, a clean worktree) it goes straight to Ship. Otherwise it takes the base in and
    runs Check again, and Review too unless only the base or the issue changed and the job's own diff came out the same.
    The trial's conversations stay confined for good; work that comes back to Implement starts another.
  - **Try with Piopio's sandboxed Build instead** has no use yet: a station can't be bound to a coding agent at all.
- **What the first real job showed** (2026-12-22, looked into 2026-12-26: 5 rounds of Implement for a change that was
  right the first time). A check in the brief compared with `HEAD`, which had the change once it was committed, so no
  code could pass it. Implement said so at the first return, and nobody saw it. And the brief's edit came with
  macOS's curly quotes, which broke the command. Now Specify is told when and where its commands run, and the commit it's
  reading; a return that changes nothing waits for you with what Implement said (`said`, on Home; not yet on the job's
  page); and quotes and dashes typed into a brief's commands are saved as a shell reads them (`straightCommands`).
- **Five real items, to merged** (2026-12-31, the `factory-pilot` label on this repository, issues #9–#13, Supervised,
  driven by Claude through the app and, while the Mac was locked or another session had the app, the same
  `factories.gate` and `factories.requeue` calls the app makes). FA-0b's test passes:
  #14, #17, #15, #20 and #21 merged, each at the commit Check and CI verified, after Update and merge, and the five issues
  closed. Each cost $0.03 to $0.07, and $0.55 with the jobs that failed or were re-queued on the way; your time at the
  gates was under a minute each where the app measured it (#20's and #21's were answered by calls, which it doesn't
  time). What it found, each fixed the same day, all but the third with a test:
  - **A worktree that went** while its job waited at Ship (four of them, cause not found): reading the pull request
    failed every two minutes with "no origin on GitHub", and Update and merge said git wasn't there. A job's worktree is
    now put back from its branch, with Setup, before its git or GitHub calls; a folder that isn't there is said as that.
  - **Setup after Update and merge:** 65 commits of main changed the protocol's types, Setup's build was from the old
    base, so typecheck failed and Implement only rebuilt, using up the job's turns. Check now sets up again first.
  - **A base worktree that failed halfway** (git couldn't write its index while the disk was busy) stayed behind. It's
    removed now.
  - **A quit during Implement's first turn** failed both jobs at the next start: the job learnt its worktree only when
    that turn came back, and making it again hit the branch. The branch and base are kept before the turn, and the
    conversation the station started is where it goes on.
  
  Seen after, and fixed on 2027-01-01, all but the last with a test:
  - **Jobs started from the branch as this Mac has it**, commits not yet pushed included, so a pull request carried
    other work until it was pushed (one showed 18 files for a 2-file change). A job now starts from the base as GitHub
    has it, as a part of an initiative already did; with no remote to read, from this Mac's, and the log says so.
  - **A transient git error at Check failed the job** (a checkout cut at 2 minutes, an index that couldn't be written),
    and only Re-queue went on, from Specify. Check runs no model: one that fails on its way waits a minute and runs once
    more, its first try kept as a failed step with what it said. Twice is the job's failure.
  - **Re-queue and Cancel left the draft pull request open**; only Close PR closed it. Both close it now, if GitHub
    still shows it open, recorded as a write; a failed job re-queued too. A failure to close it is logged.
  - **"Base moved · N commits" wasn't counted again** once the gate offered Update and merge (it said 14 for 65). The
    count and the title change in place, so the gate keeps its id under a click.
  - **A job at its turn limit after its work was done** (Check passed, only Ship left) could only be cancelled or
    re-queued. Check, a review that stands, and Ship run no model, so the limit no longer stops them; the next station
    that spends does.
  - **All factories said "All quiet"** with two jobs that had just failed; they showed only under Done on the factory's
    page. It has **Failed recently** now, above Recently shipped: the last day's failures not queued again, trials
    aside, five at most, each with the station and what it said; the line under the title counts them (the user chose
    the design, 2027-01-01).

  Seen and not changed yet:
  - **A busy main**: other sessions pushed about every 12 minutes, and Update and merge, Check and CI take 12 to 15, so
    two jobs ready together merge one at a time, each update racing the next push. One race was lost twice.
  - **What Triage and Specify read** is still this Mac's copy of the branch, so a brief can name code only it has.

### FA-5, as it's built (from 2026-12-24)

The user chose on 2026-12-24 to start with factories on a Piopio Server, before FA-1 to FA-4. **Not yet:** a factory
doesn't run on a server. How it will is in §17.

- **The sandbox on Linux** (extensions `sandbox-linux.ts`): the rules of the Mac's sandbox, kept by bubblewrap. A
  command writes only in its project, temporary folders and caches; Piopio's data and sign-ins are hidden; it has its
  own processes; a filtered network is none at all but the way to the filter's proxy, by a unix socket. Build sessions'
  commands, `edit` and `write`, the project's own commands, the engine's git reads and a trial all use it where it can
  start. Where it can't, a server's commands run as before, and a trial doesn't start.
- **Different from the Mac's:** a filtered command doesn't reach a server another command started; an empty `.pi` and
  `.git/hooks` are made when missing, so they can't be planted; `.pi` is read-only whole, and a `.pi` that's a symlink
  stops the project's commands; the coding agents' files (`.mcp.json`…) are protected only when they exist.
- **It isn't what a server in Docker will use.** Docker's defaults don't let bubblewrap start; it needs
  `seccomp=unconfined` and `systempaths=unconfined`, which loosen the container. The user didn't want that trade
  (2026-12-25), so commands there get a container of their own instead (§17). This sandbox stays for Linux outside
  Docker, where it can start.
- **The workshop, tried** (docs/spikes/workshop, 2026-12-25): §17's two containers as a prototype, with Docker's
  protections on; its 14 checks pass.
- **The workshop in the server** (2026-12-26, `src/workshop/`, `host/workshop.ts`; §17.3 step 2, without its screens):
  - One image, two containers: `piopio-server workshop` is the second. The three paths install both (`dockerRuns`), and
    Remove takes both with their volumes.
  - Each time it starts, the server tries from a command there to read a key, go out without the filter, reach the
    engine or change the system, and logs **ready for factories** or what's missing. The Mac doesn't show it yet.
  - **More than the prototype:** a command never reaches this machine or a private network, by name or by number, even
    where a rule or a trusted project would let it: `localhost` would be the engine's container, and 169.254.169.254 a
    rented machine's boot script.
  - Engine and workshop say which protocol they speak, since Update replaces only the engine.
  - Build conversations on a server use it since 2026-12-27 (§17.3 step 3).
  - `scripts/workshop-check.sh <image>` tries both containers for real.
- **What the first jobs on Piopio itself showed** (2026-12-26):
  - *Fixed:* a check in colour named no failing test; a file named in what to look at was run as a command; a requirement
    that compares with a fixed commit failed once main was merged in (its commit is now the job's base).
  - *Fixed 2026-12-27:* two pull requests used up their returns on tests that fail now and then, with nothing in them to
    fix. A failed CI now runs its failed jobs again once per commit (`GitHub.rerunFailed`, once every check has ended);
    only a second failure goes back to Implement. A check that isn't GitHub Actions', or a sign-in that may not run
    them, counts at once, as before. It costs a second run of the failed jobs, also when the failure is real.
  - *Fixed 2026-12-27:* three decisions waiting also held back jobs already begun, answered ones included.
  - *Fixed 2026-12-27:* a check's 20 minutes and a job's 90 counted the time the Mac was asleep. A check cut off that
    way half way through a build used up a return, and one job was charged 65 minutes for a turn of a few. Both count
    time awake now (`awakeTimer` in `wake.ts`).
  - **Open: a job whose returns are used up can't look at CI again.** Its only ways on are Edit Brief, Cancel and
    Re-queue, though its CI may pass by then.
  - **Open: two tests that fail now and then in CI**, cause not found: `automations.test.ts` (a time automation missed
    while the engine was off) and `models-config.test.ts` (a model the catalog drops).
  - *Fixed 2026-12-28:* "fails without the change" could be true for the wrong reason. The base's worktree only has what
    Setup makes, so where the project needs a build first and has no Setup, every test failed there and a new one
    counted as proof whatever it checked. Now a test that fails on the base runs again in a **clean copy** of the job's own
    commit, made the same way, and counts only if it passes there. If it doesn't, the requirement is unverified and says
    why, and so is a reproduction that uses the same test. It costs one more worktree, with its Setup, and one more run
    of each test that failed on the base.
- **A command's time limit ends everything it started** (2026-12-26, `factories/command.ts`): it ended only the shell, so
  a hung test runner kept the job waiting past its limit, and Stop didn't end it either.
- **`git push` in a trial, before git 2.46:** an empty push address doesn't empty the list, so a repository with a push
  address of its own could still be pushed to where no sign-in was needed. It has no program to receive it now
  (`remote.origin.receivepack`).

### FA-1, as it's built (from 2026-12-28)

- **Lines of your own** (SF45; `factories/playbooks.ts`, `runner.ts`): `lineIssues` holds SF3's rules, each said about
  its step. The editor asks for them as you change the line (`factories.line.check`), saving refuses a line that breaks
  one, and a `line.json` edited by hand into breaking one isn't read. `factories.line` gives the line, what can be
  added and the other factories on the same copy; `factories.line.set` writes the copy to your skills library and binds
  the factories you chose to it. A copy remembers the built-in line it came from (`from`), which is how it can have a
  Reproduce. A model picked for a step that goes away is dropped.
- **Research and Design** run read only and answer with a note, kept as `note-<n>.md` in the job's folder and listed in
  the job (`notes`). The steps after them get it fenced, as information. Sent back, the same conversation writes it
  again; edited, your words are what the next steps read. The gate is a decision like the others, so it's on Home and
  in notifications.
- **Which Check counts.** With several, merging and Update and merge use the first Check and Review after the last
  Implement; the ones before only decide whether the job goes on.
- **In the app** (`Factories/FactoryLineSheet.swift`; what the editor does by itself is `FactoryLineDraft` in PiopioKit):
  one sheet, where a step, taking Reproduce out and the other factories are pages of it.
- **It stops by itself** (SF16; `factories/failures.ts`, `service.ts` `failedAt`): a job that fails, or uses its returns
  at a Check or at CI, records the step and the line of the output that says why. When the last three that ended a step
  failed there with one error, apart from folders, commits and numbers, the line is `stopped` with `failures`. A job
  that got past the step breaks the row, and so does an output with nothing clear in it. Resume starts the count again.
- **Holds** are worked out each time and never stored as a state, so they end when their reason does (`service.ts`
  `hold`). Main's checks are read from GitHub every two minutes, on activating, and again before each merge; a new
  commit whose checks still run changes nothing yet, and when GitHub can't be read what was known stays. A request the day can't pay for
  puts the line on hold too, unless it's one no day could pay for. A station whose plan or credits run out marks them as
  used up for every conversation (62), and its job stays at its step, in the same conversation. If you pick another
  model for the step in Setup, the jobs that wait take it.
- **The day's limit is the line's**: raising it reaches jobs under way, unlike the other limits (SF1).
- **The same files** (SF23; `same-files.ts`): each job's files are read from its worktree after Implement and every two
  minutes, those not committed included, and compared with the project's other unfinished jobs, in any of its factories.
- **Issues from Linear** (SF31–SF35; `factories/linear.ts`, `trackers.ts`, `intake.ts`, `write-back.ts`), as drawn and approved on
  2026-12-28. Built against a fake Linear; **not yet tried with a real one**.
  - **One intake for every place.** `FactoryIntake` keeps a file a place (`intake.json` is GitHub's,
    `intake-linear.json` Linear's) with one life for both. An issue is identified by its place and key
    (`linear:ENG-123`), so `ENG-12` and `#12` are two. One place that can't be read doesn't hold up the other.
  - **Reading** calls the connector's `list_issues`, `get_issue`, `list_comments` and `list_users`. Every page is read,
    the text only when an issue is taken. Linear doesn't publish the shape of its answers: an answer that isn't
    understood is an error, never "no issues". One issue that can't be read is left out with why, and tried again.
  - **Who's one of yours:** a member Linear says isn't a guest. An issue with no such author (an integration's, Linear
    Asks') waits for Accept.
  - **Order:** Urgent and GitHub's `priority` label first, High, the rest and what you typed, Low last. A place you gave
    it by hand stays.
  - **Writing back** compares where each job is with what was written last (`tracker.json` in the job's folder), when
    the job changes and every two minutes. It reads the state before moving it, and never goes back or past what
    someone did. A comment whose answer was lost is found by its last line, `piopio:status:<job>`. Linear has no hidden
    text, so people see that line. It needs changes allowed for Linear in Settings › Connectors; what couldn't be
    written is said in Intake. A line you stopped writes nothing; one that stopped by itself still does.
  - **The issue ends** (SF35): completed, cancelled, without its label or gone, a job before Ship asks at its next step
    (`item_ended`), and a queued item leaves the queue with why. GitHub issues don't do this yet.
  - **Not on a server yet:** Move says so, and a factory there can't turn it on.
- **Issues from Jira** (2026-12-28; `factories/jira.ts`), on Atlassian's second MCP server (12). Everything of Linear's
  above holds, with a file of its own (`intake-jira.json`). Built against a fake Jira; **not yet tried with a real
  one**, and Atlassian documents neither its tools' arguments nor their answers.
  - **Arguments are read from each tool's own schema**, so one that was only renamed among the names Piopio knows still
    works. A tool that's gone, or that needs something new, is an error that names it.
  - **The filter** is a project with a label, a status or a person, as JQL that code writes. Jira doesn't list its labels, so the
    label is typed, and it doesn't list who may be assigned, so the person can only be you. **A JQL query of your own**
    (2027-01-01, as the user approved it): Setup's **Filter** › **My own JQL**, used as typed in place of the three, with
    `ORDER BY created ASC` only when it has no order of its own; what's done is still left out, and the project still
    gives the site and its statuses. **Look** and **Done** ask Jira (Preview), and Done keeps it only once Jira reads it.
    Leaving the query isn't SF35's "moved out of the filter": a status in it would make every job's own start leave it, so
    only an issue that ended or can't be found asks.
  - **Who's one of yours:** an account Jira marks `atlassian`, as creator and as reporter. Jira doesn't say who has a
    licence, so an Atlassian account from outside your company that may create issues there counts as yours. In a
    service project everyone is outside, since customers can have an Atlassian account too.
  - **Estimates** are the project's Story Points field and **acceptance criteria** the field with that name, both found by
    name. Neither is picked in Setup. Criteria are added to the text under a heading of their own.
  - **Moving** is a transition the workflow offers from where the issue is. Where there's none, Intake says so.
  - **No status comment in a service project:** its customer would read it. A question you post yourself does go there.
  - **Closed as** Won't Do, Duplicate and the like counts as cancelled, by the issue's resolution.
- **Work on a schedule** (SF46; `factories/schedule.ts`), looked at with the line's tick, so an item comes up to two
  minutes after its time. The next time is kept with the factory (`sources.schedule.next`) and written before the item
  enters, so quitting in between misses one rather than making two.
- **Dependency keeper, Test writer and Docs keeper** (SF47; `factories/gather.ts`, `playbooks.ts`). They follow the rules of
  any line, so each has a Specify that asks and a Review.
  - A Research station with `gathers` is given the facts, kept in the job's folder as `gathered.txt`; the commits' diffs go
    attached, since a station that only reads has no git. A copy of the line keeps `gathers` and `only`.
  - **Packages:** `npm outdated`, `pnpm outdated -r` and Yarn 1's, run as Check runs commands. The newest version with the same major is the
    one to update; before 1.0, with the same minor. Prereleases are left alone. Yarn 2 and later, and anything that isn't
    npm, pnpm or Yarn, can't be listed: the draft says so and can't be activated. A list that can't be read fails the job.
  - **Commits:** since the one the last finished job gathered up to, or the last week the first time or when the branch
    was rewritten; 100 at most, and 300,000 characters of diff. A job you cancel or decline leaves its commits for the
    next one.
  - **What counts as a test or documentation** is told by the file's name and folder. Rust keeps tests inside its code
    files, so there Test writer sees every change as one without a test, and may not add tests in them.
  - Changing another kind of file sends Implement back in its own rounds, and after them the job waits for you.
  - A requirement marked `(**covers** <commit>)` runs on that commit's parent, with the job's test files laid over.
- **What your automations find** (SF48; `factories/results.ts`), looked at with the line's tick, on the Mac only.
  - A run of an automation a factory takes from is told so at the end of its prompt: the first line of its answer is a title, under it
    what it found, or "Nothing to report". What counts is its last answer before you write in its conversation yourself.
  - Runs count from when the factory is activated or the automation chosen. What's found while the line is stopped comes when it goes
    on. A run that failed or was skipped adds nothing.
  - The same automation finding something with the same title while the first is still to do adds nothing.
  - Declined ones go to History. Queued again without having been accepted, they wait for Accept again.
  - The automation still tells you as it did; its page's sentence says **send it to** the factory.
- A move to your Mac, or a copy the server lets go, waits for an answer of yours still being carried out: the merge of its last job
  used to be cut short.
- **GitHub issues on a Projects board** (2027-01-01, as the user approved it; `write-back.ts`, `GitHub.projectBoards`,
  `projectItem`, `setProjectOption`, `factories.boards`): Setup's **Move it on a Projects board** under GitHub issues
  picks one of the open boards linked to the repository, its Status field (or its first single-select one) and an option
  for each moment. Only an issue already on the board moves: adding it would be a write nobody asked for. Never back: the
  field's options are in an order, and one at or past the target is left. Each move is recorded in `tracker.json` as a
  tracker's is, Stop holds it, a trial makes none. It needs GitHub's `project` permission: Piopio's own sign-in asks for
  it now, and without it GitHub's answer becomes how to give it (`gh auth refresh -s project` for the GitHub CLI's).
  Tested against a fake GitHub only.
- **Linear and Jira on your server** (2027-01-01, as the user approved it): Settings › Cloud › **Apps for your server**
  (the same row as a Worker's Apps for cloud agents, with Linear and Atlassian only). The sign-in runs on the Mac, as for
  a Worker, and its OAuth state goes to the server's `connectors.adopt`, which keeps it as the server engine's own
  account (`ConnectorHub.adoptMcp`): both register their own client, which the state carries, so the server refreshes
  its tokens itself. 33 planned the callback on the server; the Mac's is what a Worker already uses. `factories.room`
  says which trackers the server is signed in to; Move asks for the missing one, or an update from a server that says
  nothing of them. A move carries Linear's and Jira's intakes with GitHub's, so what was seen isn't taken again as new.
  `factories.tracker` takes a `factory`, so Setup's choices for one on the server come from the server's sign-in.
  **Automations stay on the Mac** (the user, 2027-01-01): they run there, and moving them is 55's, not built.
  Tested with a fake Linear MCP server and two engines; not with real Linear or Atlassian on a server.
- Still to build in FA-1: automations for a factory on the server (after 55).

### FA-2, as it's built (from 2026-12-28)

- **Kept** in `factories/<id>/scenarios.json` (`factories/scenarios.ts`), with what you saw when you tried each. An ID isn't used
  twice. A change to them counts as a change since the draft's trial.
- **Written** by a conversation that is Read only, signed out as a trial's are, on Specify's model
  (`factories/scenario-writer.ts`). It isn't searched or listed to other conversations, and it's deleted for good when it has
  answered; one left by a quit goes when Piopio opens. A coding agent can't write one.
- **Run** by Check after the project's check, with no model, each in a clean copy of the job's commit that then goes. The job's
  worktree never holds them. Like any check, one that fails runs once more, and one that ran no test is unverified.
- **What it saw** is the last line of its output that starts with `Observed:`, cut at 200 characters. A line that repeats a piece of
  the command isn't passed on, and then Implement is told only that it saw something else.
- **Who knows what:** Implement gets what was expected and what was seen. Review gets each one's ID and whether it passed. Specify
  gets nothing. The brief can't name one.
- **What it doesn't stop:** a scenario runs the job's code in the same sandbox as the other checks, so code written to spy on what
  calls it could see its arguments in a later run. It catches a change made only to pass its own test, not one that sets out to cheat the
  scenarios themselves.
- **Tested** with a trial on a real engine whose Implement special-cases the brief's test and then tries to read the scenarios with a
  command and with a read tool: a scenario catches the change, both reads are refused, and nothing outside the factory's
  folder holds the scenario's name, story or command.
- **On your server too** (SF42): they go with the factory and come back with it, IDs included, and there they're written, tried and
  run in the workshop. What the server last said keeps them, so Start Again on This Mac has them. The Mac never lists
  the conversation that writes one there. A server from before them says it can't take them, and the move asks for its update.
- A call to the server that's slow by nature (`SLOW_METHODS`) now waits as long as the app does. It used to be cut at a minute,
  and the connection with it.

### FA-3, as it's built (from 2026-12-28)

- **The item's own job is the initiative** (`factories/initiatives.ts`). Its `job.md` is the plan: a brief with a `## Jobs` part,
  one job a line, `(after 1, 2)` for what it waits for and `(tests 1)` for the requirements whose checks it writes. The engine tells
  every Specify how to write one, whatever the playbook. A trial, a job of an initiative and one you asked to keep as one job never plan.
- **A plan that can't work** (a cycle, a job that isn't there, a critical requirement with no command, more than 8 jobs) goes back to
  Specify once. If it's still wrong, the card says what's wrong and has no Approve: you edit it.
- **While its jobs run** the initiative's status is `waiting_jobs`. It takes no place in the jobs at once, doesn't count against the
  decisions waiting, and isn't reminded or cancelled for waiting. Its jobs go before the queue.
- **A job starts from the base as GitHub has it**, since what it waits for was merged there and not in your folder. Specify reads
  that commit too, in a copy that then goes when your folder doesn't have it.
- **Its pull request** says "Part 3 of 5 of" the initiative and names the issue without closing it. The factory doesn't close the
  issue when the whole works either: the initiative's page says to do it yourself, with a link. In Linear and Jira, writing back
  moves the issue once, for the whole.
- **The final check** fetches the base and runs the requirements, the project's check and the scenarios on that commit in a clean
  copy. One that fails runs once more, as in Check. The commit and the evidence stay on the initiative's page.
- **Do It Again** makes a fresh job for the same part. **Go On Without It** counts it as done for what waited. **Add a Job to Fix It**
  makes one job more, told what failed with its output, and the final check runs again after it.
- **Tested** with a whole initiative on a real engine and a pretend GitHub: five jobs, the independent ones at once, the last one
  merged with the base broken by someone else, a job to fix it, and the end only once the whole passes.
- **On your server too** (SF42): it's planned, done and checked whole there, in the workshop, with its page and its questions on your
  Mac. A factory doesn't move with an initiative halfway: asked to wait, it goes on until the whole ends, starting the jobs it has
  left, and then goes with all of them. Start Again on This Mac loses the one under way there, and a job of it left in the queue.
  A server from before them writes one brief, as it did.
- **Not yet:** a plan written by a real model.

### FA-4, as it's built (from 2026-12-28)

It comes in three parts: when it asks you with the figures, then your rules for Review, then what it learns.

- **Hands-off** (`factories/hands-off.ts`) is the factory's `preset`, kept in each job's snapshot. The engine tells every Specify, whatever
  the playbook, to add a `## Touches` part with the files it will change, and reads it with SF44's own rules. A brief without one asks
  you. The gate keeps the reasons (`because`) and the card lists them. A brief it approves has `byItself`, which goes once you edit it.
- **Triage** is told that nobody reads the brief, so in doubt it asks instead of accepting.
- **Reverted merges** (`reverts.ts`): every half hour, while a job shipped in the last 30 days, the base branch is fetched and its log
  read. A revert of a revert doesn't count. There's no `piopio.factory.escape` entry: the job keeps it (`reverted`).
- **The figures** (`figures.ts`) are worked out from the jobs each time and come with `factories.get`. An initiative's time and money
  count once it ships, but only its jobs count as jobs. Your Send Backs count from this version on: before, they weren't kept.
- **What you put right** (`corrections.ts`) stays with the job: the lines you changed in a brief or a note, and your words when you
  sent it back. It's what SF25 will learn from.
- **Your rules** (`rules.ts`, SF54) are added to Review's message with the ones the base's `REVIEW.md` lists (its list items). Review ends
  with a `## Rules` part, a line for each; one it says nothing of shows as that, never as holding. The job keeps what was said of each
  (`rules`), and Setup counts in how many jobs of the project each caught something. Like scenarios, they're read when Review runs, so a
  new one reaches the jobs under way. The server gets them with the factory and again each time they change; were it not answering,
  once it does.
- **Look back** (`lookback.ts`, `lookback-host.ts`, SF55) runs with the line's own tick, the first time after 3:00 that the engine is up, and
  asks the model Review runs on. What it already read counts for 60 days towards "in three jobs", and code counts the jobs, not the
  model. The newest corrections go first when ten cents don't pay for all of them. What you put right counts from the day this is on.
  On a server it looks back there; a rule or a lesson you save is written on the Mac, which keeps both.
- **On your server too.** An older server's engine asks for every brief and has no figures, and Setup says it needs an update.
- **Tested** with the pretend GitHub, here and on a server: from the item to the merge with one question, each reason to ask, and a
  merge undone on the base; a rule broken, sent back for and fixed; three
  corrections that propose a test; and a scenario proposed from a merge that was undone. **Not yet:** a real model's `## Touches`,
  `## Rules` or suggestions, and a real week.

### FA-5b, as it's built (from 2026-12-28)

- **Lights out** (`factories/lights-out.ts`, SF56) decides in one place, from what the job already keeps: evidence, CI, SF44's reasons, rules,
  comments. No model decides. Review is told that nobody reads the change and ends with a `## For the person` part, one line for each
  thing you should know, or None; without that part, you're asked.
- **It takes both:** the job's snapshot and the factory now must say Lights out. Turning it off, or a revert, reaches the jobs under way; turning it
  on doesn't.
- **A job that asked you stays yours:** nothing merges it later because the reason went away.
- **GitHub** (`requiredChecks`, `needsReview`): the branch's own answer and its rules, read again before each merge. The factory checks itself that
  each required check passed on the commit, since an administrator can merge without them. The merge names that commit.
- **A quit in the middle of a merge** is settled by what GitHub shows, never by merging again.
- **Tested** with the pretend GitHub: ten updates merged with nobody asked and the eleventh, which touches a workflow, asking; a revert; a
  base that moves with two jobs ready. **Not yet:** a real repository, or a real model's `## For the person`.
- **Linear's and Jira's events** (2027-01-01, as the user approved it; `factories/events.ts`): `POST
  /v1/hooks/<tracker>/<factory>` on the server's public door, open to anyone but taken only when signed with the
  factory's own secret for that tracker (Linear's `Linear-Signature`, with its `webhookTimestamp` within a minute;
  Jira's `X-Hub-Signature`, `sha256=`), up to a megabyte. An event is only "look now": its body isn't read as the issue,
  and the look every 5 minutes stays, so a lost one changes only how soon. **The webhook is made by hand** (the user,
  2027-01-01): neither MCP server creates one, so the tracker sheet's **Events** shows the address (the server's own,
  as the Mac knows it) and the secret, made the first time (`factories.events`), with where to paste them. Private
  only, or a certificate no public authority signed, says it can't be reached. Tested with a fake door and signatures;
  not with real Linear or Jira, which haven't been seen sending to a server's IP certificate.

### Experimental (SF43, confirmed by the user 2026-12-27)

Factories are an experiment you turn on: Settings › General, a last card **Experimental** with a switch, off by default
(`settings.experimental.factories`). Settings from before the switch with a factory in them start with it on.

- **Off, nothing of them shows:** no page in the sidebar, no rows in projects, no New Factory (New, ⌘K, a project's
  settings), no gates on Home, no `make_factory`. `factories.list` answers with none, and the rest refuse.
- **Off, nothing of them runs:** jobs under way stop as with Stop, back at their station; GitHub isn't read. A line
  keeps its state (on, stopped, draft), so turning factories on goes on with the lines that were on.
- **Turning it off with a line that's been on asks first,** because it stops work. With drafts only, it doesn't.
- **Turned on again,** the days a job has waited for you start again (SF22): you couldn't see it.
- **On, the page says Experimental** in a quiet tag beside its title.

## 17. A factory on your server (FA-5)

The experience was agreed with the user on 2026-12-25; the first version moves only factories with no job under way.
*Built 2026-12-28.* It says how SF18's "later on a Piopio Server" works.

### 17.1 What you see

**You see one thing, your server.** That it's two containers is never said.

**Setting it up** is Settings › Cloud › Set Up a Server… as today, by its three paths. At the end Piopio runs a command
there that tries to reach what it shouldn't, and the card says **Ready for factories**, or what's missing.

**A server set up before this** says "Your server needs an update to run factories". Its container has to be made again,
which Update doesn't do (33 §18), and its data stays:

| Set up by | What you do |
|---|---|
| SSH | One button: Piopio installs again over SSH |
| The command | Paste the new command on that machine |
| Rent one | Open (§17.4): Piopio keeps no way into the machine but the server itself |

**Moving a factory.** In its Setup, **Move…** beside "Runs on this Mac". A sheet says first:

- what goes: the queue, the intake, the limits, the stations and their instructions, the history;
- what's missing there, solved in the sheet: GitHub's sign-in, trust in the project;
- a station whose model can't go (a model on this Mac, a plan): pick another;
- **jobs under way: Wait for them, or Cancel them.** While it waits, the factory takes nothing new and says "Moving when
  2 jobs finish", with **Don't move**. A job at a gate counts as under way: it needs your answer.

Then the server clones the project and runs Setup and the check on the base (SF30). If the check gives no useful result
there (it needs Xcode, say), the factory stays on this Mac and says why. Only after it passes, or names the tests that
fail, does the server take over.

**Every day** it's the same page, with **On your server**. With the Mac closed it takes issues and works. Its gates wait,
and are on Home when you open the Mac; the phone comes with 57.

**Bring Back to This Mac** works the same way. **When the server doesn't answer**, the page says so and since when, with
what it last showed; the factory never starts on the Mac by itself, since both could take the same issue. When the
server is gone for good, **Start Again on This Mac** says that first and asks.

### 17.2 Decisions (confirmed by the user 2026-12-26)

| # | Decision |
|---|---|
| SF37 | **The workshop.** A server is two containers. Piopio's has the keys, the conversations and the network. The workshop has the projects' files and runs every command, with no network, no key and Docker's protections on. Each project is a Linux user of its own there. |
| SF38 | **The engine never opens a project's files on a server.** Reading, writing, searching, git and commands all go through the workshop. Otherwise a symlink, a git hook or a setting left by a command would act beside the keys. |
| SF39 | **Publishing goes by a bundle.** The workshop hands over the commits; the engine takes them into a repository of its own, checks that the commit is the one verified (SF13), and pushes from there. Fetching goes the other way. |
| SF40 | **One way out.** The workshop reaches the internet only through Piopio's filter (39), with a token per project. A trusted project's filter lets any public site through, but only over HTTP and HTTPS: git over SSH or a database elsewhere isn't reachable. |
| SF41 | **No workshop, no factory.** A factory doesn't start on a server without it, and never runs a command unconfined. |
| SF42 | **One side at a time.** The factory has one owner, written on both sides with a number that grows with each move. The Mac stops its own first, the server takes it and answers, and only then does it start there. If the answer is lost, neither runs until the Mac asks again. |

### 17.3 Order of work

1. ~~The workshop as a prototype~~ (docs/spikes/workshop).
2. The workshop in the server's image and its install by the three paths, with the check that ends the setup. *Built
   2026-12-26 (§16) but for its screens: Ready for factories on the card, and a server that needs an update.*
3. The engine's files, git and commands through it (SF38), first for Build conversations on a server, which run
   unconfined today. In this order:
   - *Written 2026-12-27:* Build's own tools as commands there (`workshop/tools.ts`: read, write, edit, ls,
     find, grep and bash), with pi's words and limits. ripgrep comes in the server's image for find and grep.
   - *Written 2026-12-27:* a server's project in the workshop (`workshop/projects.ts`). The engine clones
     and fetches into a repository of its own, which has the sign-in and nothing the project's commands can write, and
     hands the commits over as a bundle (SF39, the way in). `git()` runs there for a path of the workshop's.
   - *Written 2026-12-27:* a Build conversation there (`workshop/build.ts`, `BuildOpenOptions.workshop`): its
     tools are the workshop's, and its instructions, notes and, once you trust the project, skills are read through it.
     The project's own extensions, pi settings and MCP servers don't load on a server, trusted or not: they'd run beside
     the keys.
   - *Written 2026-12-27 (`Engine.useWorkshop`):* a server's projects and conversations there. A session
     started from a repository or moved from the Mac has its clone and worktree in the workshop, and goes back to the Mac
     from it.
     - **Publishing** (SF39, the way out, `WorkshopProjects.push`): the commit comes out as a bundle, its objects are
       checked, it must be the one asked for, and it's pushed from the engine's own copy, never with force. Which
       repository that is comes from that copy too: the project's commands can change what its own `origin` says.
     - Files that look like secrets travel with the conversation, read and written there.
     - Deleted with work not committed, a worktree stays where it is: there's no Trash there.
   - *Written 2026-12-27:* its checkpoints (their repository is in the project's own folder there, so its
     commands could change it, and reach nothing else), Changes, and Push, Pull and Fetch by the engine's copy.
   - *Written 2026-12-27:* commands that keep running (they end with the engine's connection, and the
     addresses they print are the workshop's, so there's no preview of them), the check after edits, Setup and Archive,
     and the project's files in the viewer.
   - *Written 2026-12-27:* a helper's own copy of the files and its way back in (60 HW6, HW7). Claude Code
     and Codex aren't offered on such a server, and refuse there: they'd run beside the keys. Learn saves what's about
     you and your skills, not the project's rules, which the agent can write itself.
   - *Turned on 2026-12-27 (`serve.ts`), wherever the server has a workshop that answers:* what's written above is used.
     - **What a server already has stays where it is** (the user): its sessions go on in `/data`, beside the keys, until
       they're finished. New ones from the same repository get a clone in the workshop.
     - A workshop that doesn't answer when the server starts never sends its projects' commands to run beside the keys.
     - **Back Up and Restore take the workshop's files** (`host/workshop-files.ts`): each project packs its own folder and
       unpacks it there, as its own user; what a restore replaces is set aside there.
     - The workshop's protocol is 2 (it has ripgrep). One that speaks 1 isn't used for sessions, nor for factories.
4. The line on the server: SF39 to SF41, with a factory made there by a test. *Written 2026-12-27, not reachable by
   people until step 5 (`factories/engine-host.ts`, `test/workshop-factory.test.ts`):*
   - Stations, the checks, the worktrees for new tests on the base, Setup and Archive all run in the workshop. If it goes
     away in the middle of a command, that's never evidence: the station fails and says so.
   - **The base is origin's**, fetched each time: nobody pulls `main` on a server. The folder Triage and Specify read
     moves up with it. When GitHub can't be read, the last known one is used, and Ship says if it moved (SF13).
   - **Ship names the commit** that was checked, and that one or none is published (SF39).
   - **No workshop, or a hole in it: no factory** (SF41). `factories.*` answers with why, and nothing is started.
     A project from before the workshop, beside the keys, can't have one.
   - **Each conversation has its own way out** (SF40), with a token of its own, no longer one per project: a trial's
     network stays filtered beside a job of the same project.
   - A trial runs there too: the workshop has none of the sign-ins, so what confines it is its network and its tools.
   - Checked on the real containers: a job from its issue to its merge, and one whose repository tries to read the keys,
     another project's files, the machine's own addresses and to push. It managed none.
5. Move and Bring Back (SF42), `factories.*` and the gates through the Mac, and the screens. *Written 2026-12-28
   (`factories/moves.ts` on the Mac, `factories/arrivals.ts` on the server, `test/factory-move.test.ts`; the screens in
   `Factories/FactoryMoveViews.swift`):*
   - **The number is the factory's `turn`.** Going up: the Mac holds it, the server takes it, clones the project and runs
     its check, holding it too; the Mac writes that it's the server's, and only then sends the start. Coming back: the
     server stops it and gives it whole, the Mac writes it as its own, and the server forgets it. A call asked twice
     for a turn does the same once.
   - **A lost answer** leaves it `unanswered`: the Mac starts nothing, and asks again when the server is back, at Piopio's
     next start, or when you ask. Until the Mac has handed it over, the move can be taken back.
   - **Two records that disagree** (a server or a Mac restored from a backup): the one with the later turn is right, and
     the other goes, once they're connected.
   - **Jobs under way** end first or are cancelled, on either side. While it waits it takes nothing new, and what comes
     into its queue goes with it. A stopped line can't wait: its jobs wouldn't end.
   - **What goes:** the queue, the intake, the limits, the stations with a copy of a playbook of yours, and the records
     of its ended jobs, so today's spend and "taken already" hold there. The files of a job stay where it was made and come
     back with it, with its conversations, which only read here. The project's check, Setup, Archive, network and
     allowed sites go too, where the server has none of its own.
   - **A model the server doesn't have** is picked before moving; its own comes back with it, unless you changed it there.
   - **While it's there**, `factories.*` calls go to the server, its gates are on this Mac's Home, and its jobs'
     conversations open. When it doesn't answer, what it last said is shown and nothing changes.
   - **Start Again on This Mac** starts from what the Mac last knew. The jobs under way there are lost, and what matches
     its source is the backlog, for you to pick from.
   - Disconnecting the server, or turning factories off (SF43), is refused while one is there.
   - **On the page:** a strip above the tabs says that it waits, moves, wasn't answered or stayed, with what you can do;
     another one that its server doesn't answer. Settings › Cloud says on your server's card whether it's ready for
     factories, or needs an update (`cloud.status`).
   - Checked on the real containers: moved, the Mac closed, the issue taken, its brief approved from Home, its pull
     request opened and merged, and brought back.

**Done when** a factory moved from the Mac takes an issue with the Mac closed, waits at its brief, and after your yes on
Home opens its pull request; and a job told to read Piopio's key, reach a site that isn't allowed and touch another
project's files does none of the three.

### 17.4 Open

- **A rented server set up before this:** decided 2026-12-26: back it up, rent another, restore, and delete the old one
  once you confirm (all exist, 33 §14 and §18).
- **Tools a project needs** (Go, Java, a system library): the workshop's system is read-only. Which come in the image,
  and how a project adds its own.
- **Tests that need Docker** don't run there.
- **Servers on localhost:** projects have separate users but share the workshop's localhost, so one can reach another's
  dev server while it runs.
- **Limits on memory and disk**, so a job can't fill the machine.
