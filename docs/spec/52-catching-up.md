# 52 · Catching up: what's left to take from the field

Status: draft 2026-12-12, from the user ("write a spec for what was left to copy"), after
research/competitors-2026-12.md §3 (kept local); the decisions are proposed, except A's PJ1, PJ3 and PJ5, confirmed
and built 2026-12-19 (A.4), and F's SM7, built 2026-12-16. §3.6 of that
research is spec 51, and §3.7 is 36 (W1), so neither is here. Each part below is independent, with its own decisions,
phases and tests, and can be confirmed or dropped on its own.

**The idea in one line:** six things T3 Code, Orca and the rest have and Piopio doesn't, each done Piopio's way:
**project scripts** (setup, run and archive per worktree, with ports and the files a worktree needs), **plan limits**
(what's left, when it resets, and carrying on then), **pick an element** in the browser and the preview, **any ACP
agent**, **the phone for this Mac** (a reorder of 30's K3), and a handful of **smaller ones**.

| Part | What | Size | Value |
|---|---|---|---|
| A | Project scripts and worktree setup | S | Very high: every worktree, and spec 51, need it |
| B | Plan limits and Continue at reset | S–M | High: the most common way a long task dies |
| C | Pick an element | S | High for web work |
| D | Any ACP agent | S | Medium-high: the long tail, and a hedge |
| E | The phone for this Mac | L | Very high: the biggest gap |
| F | Smaller ones | S each | Medium |

**Order proposed:** A, B, C and D (small, independent), then E. F's items fit between them.

---

## A. Project scripts and worktree setup

### A.1 Why
A worktree without `node_modules`, `.env` or a running dev server is a worktree nobody uses. Every tool in the field
has a file for it (T3 Code's `t3.json`, Orca's `orca.yaml` and `.worktreeinclude`, Paradev's setup scripts, Conductor's
before them). Piopio has worktrees (05 BP5) and the project's check (05 Diagnostics), and nothing in between.

### A.2 Decisions (PJ1, PJ3 and PJ5 confirmed 2026-12-19; the rest proposed)

| ID | Decision |
|---|---|
| PJ1 | **Four scripts, in the project's settings sheet** (Code, 18 CF51, beside Check after edits): **Setup** runs once when a worktree is made; **Run** starts the project (a dev server, a watcher) as a background process (05 TM4) with Preview; **Check** is Diagnostics' (DG2), unchanged; **Archive** runs before a worktree is removed. Each is one shell command line (it can call a script in the repository). Kept with the project in `projects.json`, like its rules (AP2). **Confirmed 2026-12-19; Setup and Archive built 2026-12-19** (Run waits for PJ6's ports; Check was already built): see A.4. |
| PJ2 | **Read what's there, run nothing unasked.** When a project is added, Piopio looks for other tools' files (`t3.json`, `orca.yaml`, `conductor.json`, `.worktreeinclude`) and for the obvious (`package.json`'s package manager, `Package.swift`, `Gemfile`, `pyproject.toml`), and *proposes* Setup and Run in the sheet ("Found in orca.yaml"). They're used once you save them. |
| PJ3 | **Trust first, sandbox always.** Scripts are project code: none runs before the project is trusted (47 G3). They run like the agent's `bash` in the project's mode: in the sandbox (AP5), with the project's network filter until trusted and open (39), so Setup reaches package registries and nothing else you haven't allowed. A script from another tool's file is shown in full before you save it. **Confirmed and built 2026-12-19** (A.4). |
| PJ4 | **Files a worktree needs.** A new worktree gets the files the repository lists in `.worktreeinclude` (gitignore syntax, the convention Orca and others use), within 200 MB. `.env` files and anything that looks like a key (`*.pem`, `*.key`, `credentials*`) are copied only after you tick them once in the sheet; they stay out of the sandbox's hidden paths rule (39 §1) only for that worktree. |
| PJ5 | **Heavy folders as clones.** `node_modules`, `.build`, `Pods`, `.venv`, `target` and the folders Setup names are copied from the main checkout with APFS clones (`cp -c`, copy-on-write) before Setup runs, so Setup only has to reconcile. Not APFS: left to Setup. (Spec 51 TW3 is this.) **Confirmed and built 2026-12-19** for the five named folders (A.4); "the folders Setup names" waits for PJ2's detection. |
| PJ6 | **A port per worktree.** Each worktree gets a block of 10 ports from 3100–3999, kept with the worktree. Scripts and the agent's commands see `PIOPIO_PORT` (the first), `PORT` (unless the project sets it), `PIOPIO_ROOT` (the main checkout) and `PIOPIO_WORKTREE`. The preview (22 §6) opens on the worktree's port. |
| PJ7 | **The conversation waits for Setup, briefly.** Setup shows as a terminal tab ("Setup · worktree"). The conversation's first turn starts when Setup ends, or after 10 minutes. If it fails, the turn starts anyway, and the agent is told in one line ("Setup failed: pnpm install exited 1; its last lines: …"). |
| PJ8 | **Archive before removal.** Discard and Merge into base (BP5) run Archive first (to stop containers, drop a database), with 2 minutes to finish. |

### A.3 Phases and tests

| Phase | Scope | Done when |
|---|---|---|
| **PJ-1** | PJ1, PJ3, PJ6, PJ7 for Setup and Run; the sheet | A worktree of this repository runs `pnpm install` in Setup and its Run serves on its own port while the main checkout serves on another |
| **PJ-2** | PJ2's detection and proposals; PJ4; PJ5; PJ8 | Three worktrees of a Node project each run their tests without a network install, and use under 50 MB more disk than one |

Tests: nothing runs before trust; a script from `orca.yaml` is proposed, not run; `.env` isn't copied until ticked;
ports don't collide across 12 worktrees; clones fall back on a non-APFS volume; Setup's timeout starts the turn.

### A.4 What was built (2026-12-19)

PJ1 (Setup and Archive), PJ3 and PJ5, with PJ7's part for Build conversations and PJ8's Archive on Discard and Merge
into base, which came with PJ1's Archive. Run, PJ2, PJ4 and PJ6 aren't built.

- **Where they're kept and set.** `projects.json` keeps `scripts: { setup, archive }` (`projects.configure` with
  `setup` / `archive`: one command line, `""` or `null` takes it away; a line break is refused). The project's sheet,
  How it works, has **Setup**, **Check after edits** and **Archive** rows (`ProjectScriptRow`), each saying "Runs … once
  you trust this project" while it waits for trust (`ProjectInfo.scriptsWaitForTrust`).
- **Trust and confinement (PJ3).** `Projects.scriptsFor` says whether they may run: only when pi's trust store or
  Claude Code's trusts the project (47 G3), whatever its network; turning the network off isn't trust. They run
  through `projectCommandLine`, as the check after edits does: in a Build conversation with the session's own mode,
  sandbox and network filter's proxy; elsewhere with the project's mode and network (a filtered one reaches only this
  Mac). Copying clones runs nothing, so it happens in an untrusted project too.
- **Clones (PJ5).** `cloneHeavyFolders` copies `node_modules`, `.build`, `Pods`, `.venv` and `target` from the main
  checkout with `cp -cR`, at the root and in the folders git checked out up to three levels down (a workspace
  package's `node_modules`), when the worktree doesn't have them. Only on the same APFS volume (`df` and `mount`):
  elsewhere `cp -c` quietly makes full copies, so nothing is copied. A clone that fails is removed. Either way Setup
  does the rest. This repository's `node_modules` (1.2 GB, 61,000 files) takes about 8 s.
- **Setup in Build (PJ7's part).** A conversation in a new worktree (`workOn: worktree`) is marked `setupPending`; when
  it opens, the clones and then Setup run once, as one of the session's background commands (05 TM4) marked
  `script: "setup"`, which the terminal drawer shows as **Setup · worktree**. When there's something to set up (a
Setup script, or a heavy folder to clone), messages sent meanwhile wait in the queue
  with a line saying so; the first goes when Setup ends, which it does after 10 minutes at most (it's stopped then). If
  Setup failed, didn't finish or didn't run because the project isn't trusted, the agent's first message ends with one
  line: `[Setup] Setup failed: \`pnpm install --offline\` exited 1; its last lines: …`.
- **Archive (PJ1, PJ8).** Discard runs Archive, then removes the worktree and its branch; Merge into base runs it after
  the merge and before the removal, so a merge with conflicts archives nothing. Archive has 2 minutes and runs in the
  session's background commands too; failing doesn't keep the worktree. The work board's task worktrees and Settings ›
  Storage's cleanup don't run it yet.
- **For a factory job (spec 56).** `packages/engine/src/worktree-setup.ts`:
  `setUpWorktree({ repo, branch, base, path }, host, run?)` makes the worktree, clones and runs Setup, and returns
  `{ ok, exit, lastLines, timedOut, ms, skipped?, cloned }`; `tearDownWorktree({ repo, branch, path, force? }, host, run?)`
  runs Archive and removes it; `mergeAndTearDown` is Merge into base's. `host` is `Sessions.worktreeHost()`; `run`
  can pass a `ProcessManager` (to show it) and a timeout or signal.
- **pnpm in the sandbox.** pnpm checks it can hard-link from its home store by making a folder in `~/Library/pnpm`,
  which the sandbox keeps read only (its global commands are there); it then made a new store at the top of the volume
  and refused to replace the cloned `node_modules` without a terminal. Confined commands are now told the store
  (`sandboxCacheEnv`: `pnpm_config_store_dir`, when `~/Library/pnpm/store` exists and the environment doesn't set one),
  which helps the agent's own `pnpm install` too.
- **Checked on this repository.** A Build conversation in a new worktree with Setup `pnpm install --offline`: the
  clones took about 10 s, Setup 2.4 s in the sandbox (exit 0, "Already up to date"), and the first message went after
  it, 13.5 s from creating the conversation.
- **Tests.** `packages/engine/test/worktree-setup.test.ts`: nothing runs before trust; Setup runs once per worktree and
  the first turn waits for it, in the sandbox; its timeout; clones fall back when `cp -c` fails or the volume isn't
  APFS; Archive before removal, and not after a merge with conflicts.

---

## B. Plan limits and Continue at reset

### B.1 Why
Piopio runs on plans (Claude Code, Codex, Antigravity, and ChatGPT and Claude sign-ins through pi). Hitting a plan's
limit is the usual way a long task dies, and today it ends the turn with "Try again later" (29 §1). T3 Code shows limits
and resumes at the reset; Orca shows live limits and reset times for 11 providers.

### B.2 Where the numbers come from

| Route | Source | Verified |
|---|---|---|
| Claude Code | The Agent SDK's `rate_limit_event` (`rate_limit_info`: status, window type such as five-hour and seven-day, `resetsAt`); a 429's "reset after 2h 5m" text on API-key routes | T3 Code reads both (`ClaudeAdapterV2.ts`); not tried in Piopio |
| Codex | Codex's rate-limit snapshots (used percent, window length, `resetsAt`), read with `account/rateLimits/read` from a short `codex app-server` run, since Piopio runs Codex through `codex-acp` | T3 Code probes the same way (`CodexProvider.ts`); to check against `codex-acp` |
| pi's ChatGPT and Claude sign-ins | The failure: "Server requested Ns retry delay" (29 §1) gives a reset; no usage before that | Partly |
| Antigravity CLI | None known over ACP | Shown as unknown |

### B.3 Decisions (proposed)

| ID | Decision |
|---|---|
| PL1 | **Show what's left where you choose.** The picker's row hint ("62% of 5 hours · resets 14:05"), the toolbar subtitle when a conversation's route passes 80%, and Overview › Spend's **Plans** block: each plan's windows as bars with their reset time, beside spending and never added to it (34). Unknown is said as unknown. |
| PL2 | **Continue at reset.** A turn stopped by a plan limit shows a card: "Your Claude plan's limit · resets at 14:05" with **Continue then**, **Use another model now** (the picker, the same model's other routes first, 29) and Dismiss. Continue then makes a one-shot automation (27) that sends "Continue where you left off." to this conversation at the reset plus 1 minute. The card becomes "Continues at 14:06 · Cancel". |
| PL3 | **Automations wait once by themselves.** A run stopped by a plan limit whose reset is within 6 hours is retried once at the reset, and its run says so. Later than that, it fails as today, with the reset in its message. |
| PL4 | **Several accounts, never switched by themselves.** A provider can have named accounts ("Claude · work", "Claude · personal"): Claude Code with its own `CLAUDE_CONFIG_DIR`, Codex with its own `CODEX_HOME`, each signed in once. A project picks one in its sheet. Piopio never moves a conversation to another account when one runs out: that's against some providers' terms, and T3 Code refuses it for the same reason. |

### B.4 Phases and tests

| Phase | Scope | Done when |
|---|---|---|
| **PL-1** | B.2's sources for Claude Code and Codex; PL1; PL2 | A Claude Code conversation that hits its five-hour limit shows the reset, Continue then carries on at that time by itself |
| **PL-2** | PL3; pi's routes; PL4 | A 03:00 automation that hits the limit runs at the reset; two Claude accounts are picked per project |

Tests: a scripted `rate_limit_event` updates the picker and the bar; Continue then makes one automation and Cancel
removes it; an automation retries once and only within 6 hours; no code path changes a conversation's account.

---

## C. Pick an element

> **Since 71 (proposed 2026-12-31):** picking is part of commenting on what you see. PE1–PE4 become 71's CV2, CV3,
> CV5, SG1 and DS4; a pick without a pin is 71's **Add to message**.

### C.1 Why
Orca's Design Mode, Paradev's design mode, T3 Code's element picker and Vibe Kanban's inspect mode all do this: you
point at the thing on the page instead of describing it. 22 §6 already lists it as "Later". The browser has
`browser_map` refs and screenshots (22 §3), and the preview has the project's own profile (22 §6.1).

### C.2 Decisions (proposed)

| ID | Decision |
|---|---|
| PE1 | **A pick button** in the browser pane's bar and the preview's (⌘⇧C while the pane has focus): the page highlights what's under the pointer; a click picks it; Esc leaves. |
| PE2 | **A picked element is a chip in the composer** with what the model needs: a selector, its role and name, its `browser_map` ref while the page hasn't changed, its outer HTML trimmed to 2 KB, the computed styles that decide how it looks (size, display, position, margin, padding, font, color, background), and a cropped screenshot. Several picks in one message; each chip can carry a note ("bigger", "this one overlaps"). |
| PE3 | **The page can't fake it.** The picker is a script Piopio injects in an isolated content world (`WKContentWorld`), so the page's own scripts can't see or answer it. |
| PE4 | **Outside the preview it's outside text.** A pick on a site that isn't the project's local address is fenced as text from outside (47 G2), like any web page the model reads. |

Phase **PE-1** is all of it. Done when: picking a button on the preview and writing "make this match the other one"
changes the right component on the first try. Tests: the chip's contents; the isolated world (a page script that
overrides `document.querySelector` doesn't change the pick); fencing off the preview.

---

## D. Any ACP agent

### D.1 Why
Antigravity CLI and Codex already run over ACP (`acp.ts`, `ACP_AGENTS`). T3 Code, Zed, goose and OpenHands take "any ACP
agent", and the ACP Registry is how Zed now installs agents. The adapter is written; what's missing is a way to add an
agent that isn't in Piopio's list. It's also the hedge for the Agent SDK subscription question (research §1): if
Claude Code on the SDK stops counting against plans, its ACP adapter or a terminal is the next road.

### D.2 Decisions (proposed)

| ID | Decision |
|---|---|
| AC1 | **Add an agent.** Settings › Models › Coding agents › **Add an ACP agent…**: a name, a command and its arguments (`opencode acp`, `kiro-cli acp`…), or one from the **ACP Registry**'s list, which fills them in and shows the agent's install command to copy. Piopio never runs an install command. |
| AC2 | **Same treatment as the built-in ones.** It appears in the picker (31 CA1); approvals through ACP permission requests (CA4); its session modes mapped onto Piopio's by name where they match, else Ask; checkpoints before and after each turn (CA13); Piopio's tools through `mcpServers` (CA8); titles from another provider (CA5); and CA13's rule that it starts only in a project whose network is open. |
| AC3 | **Labeled as what it is.** Its rows say "over ACP"; its setting says "Added by you · not tested by Piopio". When something it needs is missing (no modes, no models), the picker says what. |

Phase **AC-1** is all of it. Done when: OpenCode added by its command runs a conversation in this repository with
approvals in the tray and checkpoints. Tests: an agent without modes falls back to Ask; the network rule holds; a
registry entry fills the form; nothing installs.

---

## E. The phone for this Mac

*(Since 2026-12-17 this part is in [57](57-phone-app.md), a draft to confirm: Mac and cloud items together instead of
PH1's two steps, and signed requests beside PH5's relay. PH3, Keep this Mac awake, stays as written here.)*

### E.1 Why
Every successful tool in the field has a phone client (T3 Code, Orca, Happy, Paseo, Nimbalyst), and two of them were
built around it. It's what makes "leave it running" work: an approval waits for you wherever you are. Piopio's phone
app is designed (30 §6, decided CT6: iPhone, SwiftUI, shared with the Mac) but sits in K3, after K2 (chats in the
cloud), and its done-when is about the Mac being off. The field shows the other order works: the Mac does the work and
the phone is a remote.

### E.2 Decisions (proposed)

| ID | Decision |
|---|---|
| PH1 | **K3 in two steps, the Mac's first.** **K3a**: the phone reaches the Mac's items through the Worker that already exists for cloud agents (K1) and the Mac Bridge's socket (30 §5), with nothing else of K2 needed. **K3b**: cloud chats, after K2. 30 §6's design is unchanged; only the order is. |
| PH2 | **K3a's scope:** Home (what needs you, what's running), the list of conversations and agents, each transcript (with visuals and diffs read-only), the composer (send, queue, steer, Stop), the tray (approvals and questions, under the same rules as on the Mac), push notifications for what needs you and what finished, and a Live Activity for a conversation you're waiting on. Not in K3a: starting Build in a worktree from the phone, settings, the browser and computer use. |
| PH3 | **With the Mac asleep,** the phone says "Your Mac is asleep · last seen 10:42" and shows the last state read-only. Settings › This Mac & cloud gains **Keep this Mac awake while something runs** (on power only, off by default): a power assertion while a conversation or automation runs. It doesn't change 23's rule: computer use still pauses when the screen is locked. |
| PH4 | **An approval from the phone is an approval.** It goes through the same engine decision (47 G4, G5); the phone never sees an Always allow for a shell or the home folder (0.1.1). Acting approvals need the phone unlocked (iOS's own protection for notification actions). Each phone is a device token you can revoke (30 §6). |
| PH5 | **The relay is yours, and says what it sees.** The Worker in your Cloudflare account relays the phone's traffic; content passes through it in your account, as cloud agents' already does. End-to-end encryption between the phone and the Mac isn't in 30's design (§9); the pairing screen says the Worker relays the content, and the open questions ask whether K3a should add it. |

### E.3 Phases

| Phase | Scope | Done when |
|---|---|---|
| **PH-1** | Pairing, the gateway's phone socket relayed to the Mac, Home, the list, transcripts, the composer | From the phone, you send a message to a Build conversation on the Mac and read its answer as it streams |
| **PH-2** | The tray and push | A side conversation's approval arrives as a notification and is answered from it; the Mac's tray clears |
| **PH-3** | Live Activity; Keep this Mac awake | A /goal conversation shows its round on the lock screen until it's done |

Tests: a revoked device is refused at once; an approval answered on the phone and the Mac at the same time is decided
once; the phone can't reach anything a Supervised outside agent couldn't (41) unless it's the owner's paired device.

---

## F. Smaller ones

Each is one decision and one phase, S in size.

| ID | What | From | Decision |
|---|---|---|---|
| SM1 | **Batched diff comments** | Orca, T3 Code | Comments on the diff (BR3) gather as a pending review ("3 comments · Send all") instead of a message each; Send all sends them as one message with file and lines. One comment still has Send now. |
| SM2 | **Start from a Linear or Jira issue** | Orca, Emdash, T3 Code | "Work on an issue…" (PAR7) lists your assigned issues from Linear and Jira when those connectors are connected, beside GitHub's; the same worktree, title and first message, fenced as outside text. |
| SM3 | **Start from a pull request** | Orca | "Check out a pull request…" in a Build session's ⋯ menu: the PR's head in a worktree on `pr/<n>`, its description and comments as the first message (outside text), linked to the PR (G6) so its block and checks show. Someone else's PR: pushing to it is offered only when you can. |
| SM4 | **Merge from the PR block** | T3 Code, Orca | When checks pass and GitHub says it's mergeable, the PR block (G7) has **Merge** with the methods the repository allows, then offers to remove the worktree and branch. It asks once, in the block, every time: it publishes. |
| SM5 | **Reply to part of an answer** | T3 Code | Selecting text in an answer offers **Reply to this**, which quotes it in the composer. |
| SM6 | **Multi-repository projects** | T3 Code (most-voted idea), Orca | Checked first, not built: whether a conversation can work across a project's linked folders (18 CF19) with one worktree each. If not, a spec of its own. |
| SM7 | **iOS Simulator for agents** | T3 Code, Orca | For Swift projects: `simulator_*` tools over `xcrun simctl` (list, boot, install, launch, open a URL, screenshot), acting through 23's computer use on the Simulator app when granted. Moves 05 §10's "iOS Simulator integration" out of Later. **Built 2026-12-16** (05 §4 `piopio-simulator`): list, boot, build, run, open a URL, screenshot and the app's log; taps through computer use. |

---

## What this doesn't take
The IDE (Monaco, LSP, git graph, plugins, themes), 40 agents as terminals, a hosted relay, automatic account
switching, a kanban as the main view, guest links. Reasons in research/competitors-2026-12.md §4.

## Open questions
- **A, where scripts live:** in `projects.json` only (PJ1), or also as a file in the repository (`.piopio.json`) for
  sharing with others? A file is shareable but is project code to trust (PJ3) every time it changes.
- **B, Antigravity:** is there a way to read its plan's usage, or does it stay unknown until a limit is hit?
- **E, the order:** K3a before PS0 (the Piopio Server, 33)? A server is an always-on Mac substitute; the phone is
  useful without it.
- **E, end-to-end encryption:** encrypt between the phone and the Mac so the Worker only relays (as Happy and Paseo
  do), or keep 30's trust in your own Worker?
- **E, iPad:** the same app on iPad (it's SwiftUI), or iPhone only as CT6 says?

## Sources
- research/competitors-2026-12.md (kept local), and the code of T3 Code (pingdotgg/t3code at 8d6879c:
  `provider-core/src/server/usageLimits.ts`, `ClaudeAdapterV2.ts`, `CodexProvider.ts`, `docs/user/t3-json.md`) and
  Orca (stablyai/orca at 12566ec: `orca.yaml`, `.worktreeinclude`, Design Mode), read 2026-12-12.
- 05 (BP5, TM4, DG2, BR3, G6–G7, PAR7), 18 CF19 and CF22, 22 §3 and §6, 23 §4, 27, 29, 30 §5–§6 and §10, 31 CA1–CA13,
  39, 41, 47 G2–G5.
