# 54 · Onboarding: the nest

Status: **redesigned 2026-12-23.** The user asked for something progressive that says what Piopio is, asks what you
want to do, and helps you reuse what you already have, and picked **El nido** ("the nest",
[docs/design/onboarding](../design/onboarding/README.md)). **ON-1, the flow, and ON-2, what other
assistants know about you, built 2026-12-23** (§9). Left: OB-4 (the check on a clean Mac). The first version, Meet · Connect · Launch
(2026-12-13), is history in §9; its scan and test message are what the nest runs on.
It replaces [15](15-onboarding-and-areas.md) §3 (the four-step welcome). 15's areas, and Settings › General › Areas,
stay as they are. It builds on 10 (providers), 18 (one way to start a conversation), 31 (coding agents), 27
(automations) and 39 (project trust).

**The idea in one line:** Piopio hatches, says who it is, asks what you'd like a hand with, and moves in with what you
already have. Each thing you bring (your plans, your folders, your tools) falls into its nest while the sun comes up,
and it ends in a first conversation.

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

## 2. Decisions (2026-12-13, amended 2026-12-23)

| # | Decision | Decided |
|---|---|---|
| OB1 | The areas question | **Gone from first run.** All areas are on; Settings › General › Areas (15 §4) stays for hiding them later. |
| OB2 | What gets the test message | **Everything free to ask:** coding agents on a plan, pi sign-ins (ChatGPT, Claude), local servers. A pasted key is tested when you paste it, as today, plus the reply (§4.2). A provider already connected with a key is listed as "Connected", without a paid test. |
| OB3 | The model for new conversations | One, chosen by a rule, shown and changeable in the last step's box: a coding agent on a plan (Claude Code, then Codex, then Antigravity) › a pi sign-in › a key provider (its preferred model) › a local model. Auto model (28) stays off. |
| OB4 | Which repos are ticked | Up to 4 changed in the last 30 days, plus any folder you've used pi in (`~/.pi/agent/sessions`). The rest are listed unticked. |
| OB5 | Tips | One-time popovers the first time each thing happens (§4.4), **for every new user**, not only after onboarding. "Hide tips" turns them all off. |
| OB6 | Skip | The three first steps have **Skip the introduction** (to the plans), the next ones **Not now** (saves nothing), the last **Just look around**. Nothing connected: Home's composer notice already says so. |
| OB7 | Existing users | Never see it (`WelcomeGate`, as today). Settings › General › Run setup again opens it at the plans, and **Close** leaves on any step. |
| ON1 | Folder trust | Asked, **never ticked for you**. Claude Code and Codex refuse to work in a folder you haven't trusted (39 §6), so the work step asks once for the folders you bring, and the last step asks again when the first conversation would be refused. |
| ON2 | When it saves | Each step's button saves that step (§4.3), so the last step has real projects and models to offer. |
| ON3 | Tools from other apps | MCP servers set up in Claude Desktop, Cursor, VS Code and Windsurf are offered beside the folders, ticked, and turned on for conversations too. |
| ON4 | GitHub | Out of first run: it isn't needed to start, and Settings › Connectors has it. |
| ON5 | T3 Code and Orca | Their **projects** are offered with the folders (the user asked, 2026-12-23), ticked by OB4's rule. Not their conversations: Piopio has no import for them. |
| ON6 | What's remembered | Goes to **About me**, which this turns on (it's off by default). Only notes about you and how you work: Claude Code's notes about one project stay with it, since About me isn't a project's. |

## 3. The seven steps

One window, no sidebar, two halves. **On the left**, one title, at most one question, and the footer: one black button
(↩), Back, and a quiet way to skip. **On the right**, Piopio in its nest on a branch. Reduce Motion takes the movement
away and keeps the fades.

**The nest** is drawn in code from the design's paths. The sky goes from dawn to day and the sun climbs with each step.
What you bring drops into the nest and is lifted out when you take it back: a card for a plan, another behind it when
there are two, a folder, a wrench for a tool, a notebook for what it'll remember. In dark mode the sky takes dusk colours. Piopio looks at the pointer, and
always as itself here: no seasonal hats and no morning nap.

### 3.1 Hello
"Pío pío. I'm Piopio." and one sentence on what it's for. It's still in its egg. **Nice to meet you.** The scan (§4.1)
has already started.

### 3.2 How it works
"You ask. I do it. You have the last word." Three lines you can press, each with its scene in the nest: a question, a
chart it made, and "Rename 12 files?" with Allow and Deny. The content is made up.

### 3.3 What you'd like a hand with
Four tiles, as many as you like: Building software, Getting through paperwork, Writing and thinking, Keeping an eye on
things. Piopio puts something on for the last one you chose (headphones, glasses, a beret, a hat) and says a word. **It
only orders §3.6's suggestions**: nothing is turned off by it, and it isn't kept.

### 3.4 What Piopio thinks with
- **Something found:** one row per plan, key or local model, named by what you pay for ("Claude Max · Through Claude
  Code · no extra cost"), each with a switch.
  - The title says only what's true of this Mac: "You already pay for a good brain" needs a plan. A coding agent
    signed in with an API key says "Billed to your Anthropic API".
  - "Each one just answered me" shows only when every row was tested and answered. One that failed says why, with
    Retry, and is off.
  - Installed but signed out: **Copy Sign-in Command**.
  - **Use another account or a key…** opens the ways below, without the ones you have.
  - **Think with these** saves; with everything off it's **Choose later**.
- **Nothing found:** "First, I need something to think with", and four ways, by who you are and not by provider:
  I pay for ChatGPT (signs in in the browser) · I pay for Claude (copies Claude Code's install or sign-in command) ·
  I'm starting from zero (an OpenRouter key: opens the page and takes the key right there) · Nothing may leave my Mac
  (Ollama or LM Studio). **I have a key from somewhere else…** opens the Add provider sheet.
  - After a command or a download, Piopio looks again every 8 seconds and shows what it found by itself.

### 3.5 What you're working on
- **Folders** found on this Mac (OB4's ticks, five and then "Show N more"), and **tools** from other apps (ON3).
  Choose another folder…, or drop one anywhere.
- **Projects you have in T3 Code and Orca** are in the same list, wherever they are ("in T3 Code · yesterday"). Ones on
  another machine, archived or gone aren't.
- **I know what's inside, and I trust it** (ON1), when a folder is ticked.
- **Bring these** makes the folders projects and copies the tools.
- **Neither:** "Is there a folder I can help with?", a place to drop one, **Choose a Folder…**, and **Start a new
  project**, which makes its folder in ~/Piopio.

### 3.6 Where to start
"I'm settled in. Where do we start?" One box, already filled in, that you can edit; what it runs on, with a menu when
there's more than one; and three suggestions, your picks' first:

| Pick | Suggestion | Starts |
|---|---|---|
| Building software | **Explain a project** (without one, **Look at a folder**) | a session in the project, Read only |
| Getting through paperwork | **Sort out some documents** | a conversation with the documents you attach |
| Writing and thinking | **Think something through** | a conversation |
| Keeping an eye on things | **Brief me every morning** | an agent from Daily briefing; its first briefing comes now |

- The briefing shows only with a model an agent can run on: agents never run on a coding agent.
- When the project isn't trusted and a coding agent would refuse, the trust box shows here and Start waits for it.
- **Start** sends it and opens the conversation. **Nothing connected:** "I still need something to think with", with
  **Choose One** (back to the plans) and Just look around.

### 3.7 What other assistants know about you
Between the work and the start.
- **Claude Code has notes about you:** "So you don't have to start over", a line per note, green to keep or struck
  through to leave out. Six at first, the newest, kept; **Show N more** brings the rest, left out until you say.
- **None, or Bring what Claude or ChatGPT know…:** a question to copy, which also opens the one you choose, and a box
  for its answer. **Read It** has the model for new conversations make short facts of it. Without a model, or when it
  fails, the answer's own lines are used, and it says so when it failed. Then the same list, with the new ones on top.
- **Remember 3** adds what you keep to About me and turns it on. **Start Fresh**, with nothing kept, and **Not now**
  save nothing.

## 4. Behavior

### 4.1 The scan
- **One engine call**, `onboarding.scan`, starts on the first step's first frame and sends results as they come
  (`onboarding.found` events), so slow parts don't hold the rest. On a cold Mac `claude auth status` alone can take
  seconds; each check has its own timeout (8s, as `coding-agents.ts` uses).
- **What it looks for:**
  - Claude Code (`findAgent` + `claude auth status`);
  - the ACP agents, Codex and Antigravity CLI (`acp.ts` status: signed in, plan);
  - pi's subscription sign-ins and providers already connected (`models.ts`);
  - local servers (`detectLocalServers`);
  - GitHub (`github.ts` status: gh or a token), which no step shows since ON4;
  - tools set up in other apps (`mcp.detect`, a call of its own);
  - T3 Code's and Orca's projects (`onboarding.projects`): only their folders, read from a temporary copy of each
    app's database, since SQLite writes beside a file it opens;
  - repos and pi folders: the app's `BuildFirstRun.scan`, widened to look in every usual folder, not stop at the
    first (§5).
- **Claude Code's notes** (`onboarding.notes`) aren't part of it: they're read on getting to §3.7, from
  `~/.claude/projects/*/memory`. Only each note's one-line description, of type `user` or `feedback`, and never one that
  looks like a password or a key. They go nowhere but the window until you keep them.
- **What it never does:** read your files' contents, look in other folders, send anything anywhere. Repo
  scanning stays in the app, as today.

### 4.2 The test message
- **New engine method:** `models.ping { model }` sends "Reply with the word OK." with a token cap, returns
  `{ ok, ms, error? }`, and writes a usage-ledger row like any request (34).
- **For coding agents** it uses the one-off question path (31 CA5). For a key, it runs after `verifyKey` passes, on
  the provider's preferred model.
- **Results:** one that fails shows its error on the row ("Plan limit reached until 14:00", "Model not found"), with
  the switch off and a **Retry**.

### 4.3 Saving
- **Think with these** (`applyPlans`): endpoints for the local servers that are on (`saveEndpoint`); a switch turned
  off hides that provider's models (`providers.setHidden`); the model for new conversations and, when that's a coding
  agent, agents' own.
- **Bring these** (`applyWork`): the ticked folders as projects, trusted only with the box ticked; the ticked tools
  with `mcp.add` (global, on for conversations). Their settings are copied to `~/.pi/agent/mcp.json`; nothing changes
  in the other app.
- **Remember** (`applyKnow`): `aboutMe.change` adds the facts you keep, as one change in About me's history, and
  `aboutMe.enabled` goes on.
- **Going back and unticking** takes out what this onboarding added, its trust and its facts. It never touches a project or tool
  that was there before.
- **Not now** saves nothing. A key you paste, or a sign-in, is saved when it's done, as in Settings.

### 4.4 Tips
- **When they show:** a popover from the chick, once each, the first time:
  - a run's process line appears ("That grey line is everything it did. Click it any time.");
  - an approval waits in the tray ("Piopio asks before it changes anything. ⌘↩ allows; typing below says why not.");
  - the permissions chip is used, or a run would be blocked by it (the four modes, ⇧⇥);
  - the sidebar gets its first project or agent.
- **Hiding them:** a "First run · tips on · Hide" pill in the conversation's toolbar until all four have shown.
- **Storage:** `UserDefaults` `tipsSeen` (a set) and `tipsOff`. It's app state only; the engine doesn't know.

## 5. Implementation notes
- **In the app**, `Onboarding/`: `OnboardingView` (steps, footer, the nest's scene), `OnboardingModel` (what was found
  and chosen, saving), `NestStage` (the drawing), one file for each step's page, and `OnboardingParts` (shared styles).
- **In PiopioKit**, `OnboardingFlow.swift`: the picks, the suggestions and their order, how plans are named, and whose
  key a pasted one is.
- **Gate:** `WelcomeGate.decide` and `welcomeVersion` stay as they are. (Bumping the version, as first planned, would
  show the new flow to no one new and the existing-user tip to everyone again.)
- **Repo scan:** `BuildFirstRun.scan` looks in every usual folder (Proyectos, Projects, Developer, Code, code, src,
  dev, repos) and merges them, newest first, up to 12. It adds pi's folders, marked "used with pi". It stays off the
  main thread.
- **Protocol:** add `onboarding.scan` and its `onboarding.found` event, and `models.ping`, to `@piopio/protocol`, with
  engine tests using the fake Claude Code and ACP agents (`PIOPIO_FAKE_CLAUDE_CODE`, `PIOPIO_FAKE_ACP`) and the faux
  model.
- **Captures:**
  - `PIOPIO_DEMO_WELCOME=1` with `PIOPIO_DEMO_WELCOME_STEP=hello|how|want|plans|work|know|start`, and
    `PIOPIO_DEMO_WELCOME_PICK` for what's chosen on it ("2", "0,3"; on know, "1" asks them);
  - `PIOPIO_DEMO_WELCOME_ANSWER` is what's pasted from Claude;
  - `PIOPIO_DEMO_SCAN=none` finds nothing; `demo` makes up the folders and tools;
  - `PIOPIO_DEMO_TIPS=1` to show every tip at once.
- **Spec 15:** §3 gets a note pointing here, and its §8 "The welcome" bullet becomes history.

## 6. Phases
- **OB-0 to OB-3** (2026-12-13): the scan and the test message, the first version's three screens, and the tips (§9).
- **ON-1 · The flow:** §3.1 to §3.6, the nest, folder trust, the tips' words, OpenAI keys told apart. **Built.**
- **ON-2 · What they know about you:** §3.7, and T3 Code's and Orca's projects (ON5). **Built.**
- **OB-4 · Check:** a run on a clean macOS user account with nothing installed, with Claude Code only, and with Ollama
  only.

## 7. Done when
- On a Mac with Claude Code signed in and a repo in ~/Code, a new user reaches a streaming answer about that repo
  without typing.
- No row or title says a model answered, or costs nothing, when that isn't so.
- No first conversation is refused for lack of trust without having been asked for it.
- With nothing installed and no key, there's a way in for someone who pays for ChatGPT, for Claude, or for nothing.
- Existing users never see it. Run setup again opens the plans with what's on.
- Each tip shows once, and Hide stops them all.

## 8. Also decided
- **Telegram:** should onboarding offer it when an agent is chosen at the end, or leave it to the agent's Setup? Decided:
  leave it to the agent's Setup.
- **The CLI:** Orca installs one and T3 Code ships `t3`. Piopio has an MCP server (41). Should onboarding offer to add
  Piopio to Claude Code and Codex as an MCP server? Decided: not in v1; maybe later.
- **The cloud:** Piopio Server and Cloudflare stay out of first run.

## 9. What's built

**ON-2 (2026-12-23): what they know about you, and T3 Code's and Orca's projects.** The engine's `what-they-know.ts`
and `other-apps.ts`; `OnboardingKnow.swift` in the app.
- **Facts are written without a subject** ("Likes short answers"), not "You like…" as drawn: a model that reads "you"
  in About me could take it as itself. An answer read by its lines keeps its own words.
- **About me isn't read in projects**, so a fact kept here doesn't reach a project's conversations, and the step says so.
- **Orca's format** comes from its public code (its SQLite profile, and the JSON of older versions): it wasn't on the
  Mac this was built on. T3 Code's was checked against a real installation's tables.
- **Tests:** `what-they-know.test.ts`, `onboarding.test.ts`, `OnboardingFlowTests.swift`, `CodeFoldersTests.swift`.
- **Checked in the app**, with a made-up home: the list ([light](../design/onboarding/screenshots/54c-know.png),
  [dark](../design/onboarding/screenshots/54c-know-dark.png)), the question, no notes, and T3 Code's and Orca's
  projects in the work step. With real clicks: remember two, go back, change them, and About me had just the new two;
  an answer read by its lines, then remembered.
- **Not checked:** a real model reading an answer, a real answer from Claude or ChatGPT, and a real Orca.

**ON-1 (2026-12-23): the nest** (`App/Piopio/Onboarding/`). Everything in §3 except §3.7, and §4.3. What it fixes from
the first version:
- **Trust.** The folders it added kept a filtered network, so a first conversation on Claude Code or Codex was refused
  (39 §6) unless Claude Code already trusted the folder.
- **OpenAI keys** (`sk-proj-`, `sk-svcacct-`, `sk-admin-`, and the old ones) weren't recognized when pasted. A bare `sk-` key is
  still not guessed: other providers use it too.
- **The tips** named the permissions as they were, and a + in the sidebar that's now **New**.
- **Tests:** `OnboardingFlowTests.swift` (suggestions, plan names, titles, keys).
- **Checked in the app** (a copy with its own bundle id, a made-up home, the scripted model and the pretend agents):
  every step light, plans and work dark ([54b-nest-dark](../design/onboarding/screenshots/54b-nest-dark.png)), the
  empty Mac's plans and work, and the 760 pt window. With real clicks from the plans: Think with these, Bring these,
  Start held until the trust box is ticked, and an answer in the project, Read only. Only that project was trusted, and
  the tool was in `mcp.json`.
- **Not checked:** a real sign-in, install or pasted key; dropping a folder; a briefing and documents started from
  here; going back and unticking; Reduce Motion and VoiceOver by hand. OB-4 covers the real accounts.

### The first version (2026-12-13), replaced by the nest
The scan, the test message and the tips are still in use; the three screens (OB-1, OB-2) are gone.

**OB-0 (2026-12-13): scan and ping, engine and PiopioKit.**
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
  - Build's empty state and the recent folders (Home, sidebar) use it instead of the old `BuildFirstRun.scan`'s first-folder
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
  - A project's permissions chip: "You choose how much it may do · Read only, Plan, Ask, Auto-edit or Full auto…".
  - The first project or agent: "Your projects and agents are in the sidebar · add more with New, at its top".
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
