# 54 · Onboarding: meet, connect, launch

Status: decided 2026-12-13. The user picked concept B of three (design canvas in
[docs/design/onboarding](../design/onboarding/README.md)) and confirmed §2 and §8 as proposed. **OB-0 to OB-3 built 2026-12-13** (§9); OB-4, the check on a clean Mac, is left.
It replaces [15](15-onboarding-and-areas.md) §3 (the four-step welcome). 15's areas, and Settings › General › Areas,
stay as they are. It builds on 10 (providers), 18 (one way to start a conversation), 31 (coding agents), 27
(automations) and the GitHub sign-in (05, `github.ts`).

**The idea in one line:** three full-window screens. **Meet** says what Piopio does in four drawings while it looks
around your Mac. **Connect** shows what it found (the coding agents and plans you already use, local models, your
repos, GitHub), each one checked with a real one-word reply, behind one button. **Launch** offers three real first
runs chosen from what was found. Each opens a real conversation that points things out the first time they happen.

## 1. Why

- **The welcome we have asks before it shows.** Its first screen is "What's Piopio for you?" (Build, Chat, Agents).
  People can't answer that before they've seen the app. Since 18 the answer barely matters: conversations are always
  on, and notebooks and the Chat switch are gone.
- **"Connected" isn't proven.** `verifyKey` lists a provider's models; a key can pass and still be unable to answer
  with the model picked. The 2026-12-12 UX review (P2, kept local) found setup can end with no working
  conversation.
- **The app ends on an empty Home.** The welcome's Ready step offers first steps, but none of them is a real run.
  The audit asked for a first task that reads ("Explain this folder") and an agent's first message, without another
  choice of destination.
- **Other apps set the bar low.** T3 Code needs an agent CLI installed and signed in first and has no setup of its
  own. Orca's Getting Started turns on notifications, picks a default agent from those it detects, installs its CLI
  and connects GitHub. Neither explains what it's for or ends in a real run. Piopio can do both, because it already
  knows how to find each of these things (§5).

## 2. Decisions (decided 2026-12-13)

| # | Decision | Decided |
|---|---|---|
| OB1 | The areas question | **Gone from first run.** All areas are on; Settings › General › Areas (15 §4) stays for hiding them later. |
| OB2 | What gets the test message | **Everything free to ask:** coding agents on a plan, pi sign-ins (ChatGPT, Claude), local servers. A pasted key is tested when you paste it, as today, plus the reply (§4.2). A provider already connected with a key is listed as "Connected", without a paid test. |
| OB3 | The model for new conversations | One, chosen by a rule, shown and changeable on Connect: a coding agent on a plan (Claude Code, then Codex, then Antigravity) › a pi sign-in › a key provider (its preferred model) › a local model. Auto model (28) stays off. |
| OB4 | Which repos are ticked | Up to 4 changed in the last 30 days, plus any folder you've used pi in (`~/.pi/agent/sessions`). The rest are listed unticked. |
| OB5 | Tips | One-time popovers the first time each thing happens (§4.4), **for every new user**, not only after onboarding. "Hide tips" turns them all off. |
| OB6 | Skip | "Skip to Piopio" on every screen opens the app with whatever is already connected. Nothing found and nothing connected: Home's composer notice (grey README, Composer notice) already says so. |
| OB7 | Existing users | Never see it (`WelcomeGate`, as today). Settings › General › Run setup again opens it at Connect, not Meet. |

## 3. The three screens

One window, as today: no sidebar, a progress strip of three named bars (Meet · Connect · Launch), a footer with Skip
to Piopio on the left and Back and the one black button on the right (↩). Reduce Motion turns the transitions into
fades.

### 3.1 Meet
- **Headline:** "AI that works with you, at home on your Mac", over the chick (the welcome's `ChickSays` avatar, not
  Home's animated `PiopioPerch`).
- **Four tiles**, each a drawing on its own field (yolk, blue, green and grey; the What's New fields) with a name and
  one line:
  - **Conversations:** ask anything, attach anything; answers can come back as charts, documents or small apps.
  - **Projects:** a folder on your Mac; Piopio, or your own Claude Code or Codex, reads, plans and edits, and asks
    first.
  - **Agents:** assistants that keep going while you're away, with memory, schedules and your messaging apps.
  - **Automations:** when this happens, do that; on a schedule, a file, a PR, an email.
  - The drawings are SwiftUI shapes, not images, so they follow dark mode and the type size. Each moves once, gently,
    when the screen appears.
- **Three promises** under the tiles: no account (keys in your Keychain); you approve changes; every step and cent
  shown.
- **The scan starts here.** The footer says "I'm already looking around your Mac…" while it runs, and "Found 6
  things" when it's done.
- **Copy rule:** a tile names only what's built. The drawings use made-up content.

### 3.2 Connect
Title "Your Mac is already set up." when something was found, else "Let's give Piopio something to think with." The
subtitle says the search stayed on this Mac and each model got a one-word test.

Three groups of boxed rows (Settings' `settingsRows()` style), and a yolk summary beside them that wraps below at
narrow widths:

- **To think with:**
  - One row per coding agent: icon, name, plan and sign-in ("Max plan · signed in"), the test's result ("✓ answered in
    1.1s") and a switch, on when the test passed.
  - Installed but not signed in: **Sign in…**, which opens the agent's own sign-in, as Settings › Models does.
  - Not installed: listed under a folded "More ways" with how to install them.
  - Then pi sign-ins already on this Mac and local servers found (`endpoints.detect`), the same way.
  - Last row: **Or a key**, a field that takes any provider's key (the provider is told apart by its prefix where it
    can be, else a menu), verified as you paste.
  - Nothing found at all: the group opens on the ways to connect, in the 15 §3 order (ChatGPT sign-in, OpenRouter key,
    a local model), and the summary says what each costs.
- **To work in:** the repos found (§5), ticked by OB4, with branch and "2 changes". A ticked repo becomes a project
  when you continue, as the welcome's Add does today. Drop a folder anywhere on the screen to add it.
- **Also found:** GitHub, "signed in as @login with gh" or **Sign in with GitHub** (the OAuth app). Nothing else
  goes here in v1.
- **The summary** in yolk says what this gets you, in sentences:
  - "New conversations use Claude Code. Your Max plan, no extra cost." with **Change**, a menu of the models
    switched on (OB3).
  - "Also ready: Codex and qwen3-coder."
  - "3 projects, each with its conversations, diffs and terminal."
  - "Agents in your cloud need a provider key" when only plans and local models are on (13 §5.1).
  - Last: "Checked just now: each model answered a one-word test. Cost: $0.00."
- **The button:** **Use these** saves the switches and repos, and sets the default model. With nothing that answers,
  it reads **Set up later** and Launch says so (§3.3).

### 3.3 Launch
- **Title:** "Let's do something real." Below it, three cards, each naming where it runs and on what ("In storefront ·
  Claude Code"), a title, one line, and chips for what it may do and what it costs ("Read only · about 1 min · on your
  plan"). The first is selected; ↩ starts it.
- **Which three** (from what Connect kept):

  | Found | Card 1 | Card 2 | Card 3 |
  |---|---|---|---|
  | a project | **Explain this project** (Read only) | **Find one small thing to fix** (Plan, then Ask before edits) | **Brief me every morning** (an agent) |
  | no project | **Look at a folder** (picker, Read only) | **Make me a small app** (a conversation, `make_app`) | **Brief me every morning** |

  - The agent card shows only when a pi model is on: agents run on pi-durable, not on a coding agent. Without one, the
    third card is **Ask anything**, a conversation with no project.
  - The briefing comes from the Daily briefing template. Its first run happens now, and notifications are asked for
    by the existing `Notifier` when it first tells you something.
- **Or ask your own:** the Home ask box below the cards, with the project chip and the default model.
- **Start** opens the main window on that conversation with the prompt **sent**, not just typed: the first answer
  starts streaming as the window appears.
- **Nothing connected** (Set up later): the title is "Choose a model when you're ready", the cards are replaced by
  **Connect a model** (back to Connect) and **Look around first** (Home), as the audit asked.

## 4. Behavior

### 4.1 The scan
- **One engine call**, `onboarding.scan`, starts on Meet's first frame and sends results as they come
  (`onboarding.found` events), so slow parts don't hold the rest. On a cold Mac `claude auth status` alone can take
  seconds; each check has its own timeout (8s, as `coding-agents.ts` uses).
- **What it looks for:**
  - Claude Code (`findAgent` + `claude auth status`);
  - the ACP agents, Codex and Antigravity CLI (`acp.ts` status: signed in, plan);
  - pi's subscription sign-ins and providers already connected (`models.ts`);
  - local servers (`detectLocalServers`);
  - GitHub (`github.ts` status: gh or a token);
  - repos and pi folders: the app's `BuildFirstRun.scan`, widened to look in every usual folder, not stop at the
    first (§5).
- **What it never does:** read files' contents, look outside the usual folders, send anything anywhere. Repo
  scanning stays in the app, as today.

### 4.2 The test message
- **New engine method:** `models.ping { model }` sends "Reply with the word OK." with a token cap, returns
  `{ ok, ms, error? }`, and writes a usage-ledger row like any request (34).
- **For coding agents** it uses the one-off question path (31 CA5). For a key, it runs after `verifyKey` passes, on
  the provider's preferred model.
- **Results:** one that fails shows its error on the row ("Plan limit reached until 14:00", "Model not found"), with
  the switch off and a **Retry**.

### 4.3 Saving
- **Use these** writes only what changed:
  - the default model, through the same path Settings › Models uses (`engine.hub.defaultModel`);
  - endpoints to add (`saveEndpoint`);
  - the repos, through the project add the welcome already uses;
  - a switch turned off hides that provider from the model picker (`providers.setHidden`).
- **Nothing** is written before Use these, so Back and Skip leave the Mac as it was. The one exception is a key you
  pasted, which is saved when it's verified, as today.

### 4.4 Tips
- **When they show:** a popover from the chick, once each, the first time:
  - a run's process line appears ("That grey line is everything it did. Click it any time.");
  - an approval waits in the tray ("Piopio asks before it changes anything. ⌘↩ allows; typing below says why not.");
  - the permissions chip is used, or a run would be blocked by it (the four modes, ⇧⇥);
  - the sidebar gets its first project or agent.
- **Hiding them:** a "First run · tips on · Hide" pill in the conversation's toolbar until all four have shown.
- **Storage:** `UserDefaults` `tipsSeen` (a set) and `tipsOff`. It's app state only; the engine doesn't know.

## 5. Implementation notes
- **WelcomeView** is replaced. A new `Onboarding` folder in the app holds `OnboardingView` (steps, footer, progress),
  `MeetStep`, `ConnectStep`, `LaunchStep` and `FirstRunTips`.
  - `ChickSays` and the key-verify field move over.
  - The four-card setup step, the template cards and About me leave: About me is learned in conversation (14).
- **Gate:** `WelcomeGate.decide` and `welcomeVersion` stay as they are. (Bumping the version, as first planned, would
  show the new flow to no one new and the existing-user tip to everyone again.)
- **Repo scan:** `BuildFirstRun.scan` looks in every usual folder (Proyectos, Projects, Developer, Code, code, src,
  dev, repos) and merges them, newest first, up to 12. It adds pi's folders, marked "used with pi". It stays off the
  main thread.
- **Protocol:** add `onboarding.scan` and its `onboarding.found` event, and `models.ping`, to `@piopio/protocol`, with
  engine tests using the fake Claude Code and ACP agents (`PIOPIO_FAKE_CLAUDE_CODE`, `PIOPIO_FAKE_ACP`) and the faux
  model.
- **Captures:**
  - `PIOPIO_DEMO_WELCOME=1` with `PIOPIO_DEMO_WELCOME_STEP=meet|connect|launch`;
  - `PIOPIO_DEMO_SCAN=full|agents|local|none` to fake what's found;
  - `PIOPIO_DEMO_TIPS=1` to show every tip at once.
- **Spec 15:** §3 gets a note pointing here, and its §8 "The welcome" bullet becomes history.

## 6. Phases
- **OB-0 · Scan and ping (engine):** `onboarding.scan`, `onboarding.found`, `models.ping`, the wider repo scan.
  Tests for each source and for a source that times out.
- **OB-1 · Connect and Launch:** the two screens replace the current welcome. Meet is a plain title until OB-2. Use
  these, the card rules, the sent first prompt, the nothing-connected path.
- **OB-2 · Meet:** the four drawings, the promises, the scan's footer line.
- **OB-3 · Tips:** the four popovers and the toolbar pill, for every new user.
- **OB-4 · Check:** captures of every screen and state, and a run on a clean macOS user account with nothing
  installed, with Claude Code only, and with Ollama only.

## 7. Done when
- On a Mac with Claude Code signed in and a repo in ~/Code, a new user reaches a streaming answer about that repo with
  three clicks (Continue, Use these, Start) and no typing.
- Every model row that says ✓ has answered a real message. A row that failed says why and stays off.
- Nothing is saved before Use these, except a verified key.
- With nothing installed and no key, the flow ends on "Choose a model when you're ready", and Home's notice offers to
  connect.
- Existing users never see it. Run setup again opens Connect with what's on.
- Each tip shows once, and Hide stops them all.

## 8. Also decided
- **Telegram:** should Connect offer it when an agent is chosen on Launch, or leave it to the agent's Setup? Decided:
  leave it to the agent's Setup.
- **The CLI:** Orca installs one and T3 Code ships `t3`. Piopio has an MCP server (41). Should onboarding offer to add
  Piopio to Claude Code and Codex as an MCP server? Decided: not in v1; a row in Also found later.
- **The cloud:** Piopio Server and Cloudflare stay out of first run. The agent card's "Agents in your cloud need a
  provider key" is the only mention.

## 9. What's built

**OB-0 (2026-12-13): scan and ping, engine and PiopioKit.** No screen uses them yet; OB-1 does.
- **`onboarding.scan { scanId }`** (`onboarding.ts`, `handlers/onboarding.ts`):
  - four sources at once, each as an `onboarding.found` with the `scanId` as soon as it answers: `agents` (`listAgents`),
    `providers` (connected ones, without the agents: `listProviders(…, { agents: false })`), `local`
    (`newLocalServers`, now shared with `endpoints.detect`) and `github` (`github.status`);
  - each source has its own time limit (agents 60s, the rest 10–15s). One that fails or runs out is a `problem`, not
    an error;
  - the result is all four, plus `suggested`, the OB3 model (`suggestModel`).
- **`models.ping { model }`** (`ModelHub.ping`) returns `{ ok, ms, error? }` and never throws for the model's own
  failure:
  - Claude Code answers through its one-off question path (31 CA5);
  - Codex and Antigravity through the new `AcpAgent.complete`, a throwaway session that refuses every permission;
  - pi models through `completeSimple`, with a usage-ledger row whose purpose is "ping" (the ledger code is now shared
    with `utility`).
- **Protocol:** `LocalServerFound`, `GitHubStatus` (now also `github.status`'s result), `OnboardingSource` and
  `OnboardingProblem`. Both methods are slow calls in the app's `EngineClient`.
- **Repo scan:** `CodeFolders` in PiopioKit:
  - every usual folder, merged and newest first; a repo's date is the newer of its folder and its git index;
  - `~/Code` and `~/code` count once on a case-insensitive disk;
  - pi's folders are added and marked `usedWithPi`;
  - `ticked` is OB4.
  - Build's empty state and the recent folders (Home, sidebar) use it instead of `BuildFirstRun.scan`'s first-folder
    scan.
- **Tests:** `test/onboarding.test.ts` covers `scanMac`, `suggestModel`, and both methods through the engine with the
  pretend Claude Code and ACP agents. `CodeFoldersTests.swift` uses a made-up home.
- **Not verified:** a real Claude Code, Codex, Antigravity, Ollama or GitHub CLI on a clean Mac (OB-4). The pretend
  agents answer every ping.

**OB-1 (2026-12-13): Connect and Launch replace the welcome** (`App/Piopio/Onboarding/`; `WelcomeView.swift` is gone).
- **`OnboardingView`:** three named bars, Skip to Piopio, Back and the one black button.
  - Meet was a chick message with four one-line rows until OB-2 drew it. Its footer says "I'm already looking
    around your Mac…", then "Found N things to use".
  - Run setup again opens Connect, with no Back to Meet (OB7).
- **`OnboardingModel`:**
  - runs `onboarding.scan` and takes each `onboarding.found` as it comes (`EngineController.onboardingFound`);
  - pings every row that's free to ask (coding agents, sign-ins, this Mac's endpoints, a key pasted here);
  - keeps the switches, the ticked folders (`CodeFolders.ticked`) and the model picked with Change.
  - **Use these** (`apply`):
    - adds the local servers that are on and hides the models of providers switched off;
    - adds the ticked folders as projects;
    - sets the chat default (OB3);
    - when that default is a coding agent and agents have no model of their own, gives agents the first pi model.
- **`OnboardingConnect`:** the three groups as boxed rows and the yolk summary, side by side or stacked.
  - Each model row shows its test: "✓ answered in 1.1s", or why it failed, with Retry and its switch off.
  - Signed-out agents copy their sign-in command and offer Check again. Missing ones are under "More ways".
  - Or a key tells OpenRouter, Anthropic and Google keys apart by prefix, saves the key once it checks out, then
    tests it. Other providers… and Custom endpoint… open the Add provider sheet.
  - Folders can be dropped anywhere on the screen.
  - GitHub signs in by device code inline (`GitHubDeviceSignIn`, now shared with Settings).
- **`OnboardingLaunch`:**
  - **The cards:** they follow §3.3's table. Start (↩, or a double-click) creates the session or chat and sends its
    prompt, then opens it.
  - **The agent card:** it hatches Daily briefing and runs a trial briefing right away.
  - **Or ask your own:** Home's AskBox.
  - **Set up later with nothing connected:** "Choose a model when you're ready", with Connect a model and Look
    around first.
- **Differences from §3:**
  - Local servers found but not added show their model count, not a test. They have no provider until Use these
    adds them.
  - Switching off a coding agent doesn't hide it from the picker: agents' models have no hidden list.
  - Change offers one model per provider; the full choice stays in Settings › Models.
  - The tips are OB-3.
- **Checked:**
  - the app builds;
  - captures of Connect (stand-in Claude Code, Codex and Antigravity found, each answering; folders ticked by OB4;
    Opus suggested) and Launch (the no-project cards), with `PIOPIO_DEMO_WELCOME=1` and
    `PIOPIO_DEMO_WELCOME_STEP=connect|launch`, `PIOPIO_FAUX=1`, `PIOPIO_FAKE_ACP=1` and `PIOPIO_FAKE_CLAUDE_CODE=1`.
- **Not checked by hand:** Use these followed by Start, the GitHub sign-in from Connect, a pasted key and a dropped
  folder (OB-4).

**OB-2 (2026-12-13): Meet** (`OnboardingMeet.swift`).
- **The top:** "Pío pío. Here's Piopio in a minute." over the headline, with the welcome's `Chick` on the right; it
  straightens once as the screen appears.
- **Four tiles** in an adaptive grid, four across at the usual width. Each is a drawing made of SwiftUI shapes on
  What's New's fields: yolk, data blue, data green, and `dsChip` for grey.
  - Conversations: a question, an answer's lines, and a chart whose bars grow.
  - Projects: a file's diff, with the added line sliding in, and Deny / Allow.
  - Agents: an 8:00 schedule, and a briefing message that pops in.
  - Automations: When a file lands in Invoices ↓ Do rename it.
  - Each moves once. With Reduce Motion they're drawn finished.
  - The drawings are hidden from VoiceOver; each tile reads as its name and line.
- **Three promises** under a hairline, side by side or stacked.
- **Captures:** [54a-meet](../design/onboarding/screenshots/54a-meet.png) and
  [54a-meet-dark](../design/onboarding/screenshots/54a-meet-dark.png). For dark mode, set `appearance` to `dark` in
  the capture copy's defaults.

**OB-3 (2026-12-13): the tips** (`FirstRunTips.swift` in PiopioKit, `Onboarding/FirstRunTipsStore.swift`).
- **Where they show:** as the composer's notice, its least urgent one, one at a time. The bird glyph, what it is in
  the title and what to do after it, then Hide tips and ✕. ✕ marks the tip seen.
- **Order:**
  - Something waiting in the tray: "Piopio asks before it changes anything · ⌘↩ allows; typing below says why not".
  - A step line in the transcript: "That grey line is everything it did · click it any time to see each step".
  - A project's permissions chip: "You choose how much it may do · Read only, Plan, Ask before edits or Auto-edit…".
  - The first project or agent: "Your projects and agents are in the sidebar · add more with its +".
- **Who gets them:** turned on when onboarding shows (OB5: every new user), so people who used Piopio before never
  see them. They're kept in `UserDefaults` as tipsActive, tipsOff and tipsSeen.
- **Differences from §4.4:**
  - They're the composer's notice, not popovers pointing at the thing. They need no anchors in the transcript,
    which is drawn by TextKit.
  - Hide tips is on each tip, not a pill in the toolbar.
  - The sidebar's tip shows in the composer, not in the sidebar.
- **Tests:** `FirstRunTipsTests.swift` covers order, Hide and the stored form.
- **Capture:** `PIOPIO_DEMO_TIPS=approval|processLine|modes|sidebar` shows that tip whatever is happening.

## Sources
- T3 Code: [flaviocopes.com/t3-code](https://flaviocopes.com/t3-code),
  [betterstack.com T3 Code guide](https://betterstack.com/community/guides/ai/t3-code/).
- Orca: [github.com/stablyai/orca](https://github.com/stablyai/orca),
  [Orca tutorial on dev.to](https://dev.to/techlatestnet/orca-tutorial-multi-agent-ai-coding-workspace-from-scratch-3lem).
