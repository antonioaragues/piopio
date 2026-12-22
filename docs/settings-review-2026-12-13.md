# Settings review — 2026-12-13

A full pass over Settings after a month of growth: information architecture, simplicity, things that belong
elsewhere, duplicates, and design. Based on the code (19 files, ~8,900 lines of SwiftUI) and captures of every page
in a clean Debug copy. Spec 45 (settings architecture, 2026-12-01) is the baseline.

## 1. Verdict

The bones from spec 45 hold: four groups, boxed cards, typed links, one black action per page. What drifted is
**where things live**. Settings has three habits that make it feel bigger than it is:

1. **Lists of your things inside Settings.** Rows that grow with every project, agent or server (Permissions'
   projects and Learning's agents are gone as of today; Tools' per-project MCP groups and Memory's agent rows are
   left). Settings should hold defaults and pointers. Each thing's own settings live on the thing (SR1).
2. **Thin pages.** The System group has four pages with five cards between them (This Mac 1, Cloud 1 when not
   connected, Outside agents 2, Backup 1 row). SR3 says a one-card page folds into a neighbour.
3. **One subject in many places.** GitHub is in five places, Build's settings are spread over five pages, and the
   Quick Chat shortcut and model sit on two different pages.

**Proposal: 12 pages → 10**, nothing removed, about a dozen rows moved (§6). Plus a short list of bugs and stale copy
that can be fixed now (§4).

## 2. What's there today

| Page | Cards | Grows with | Pushed pages / sheets |
|---|---|---|---|
| General | Areas, App (6–7 rows) | — | — |
| Conversations | Suggestions (1), Side conversations in Build (3) | — | — |
| Models | Providers, Coding agents on this Mac, Which model does what (6) | providers | provider detail, Add provider (3 pages), sign-in |
| Memory | What Piopio remembers, Search, Past conversations, Learning, Your data | **agents** | About me, memory browser, history |
| Connectors | Connected, Not connected | accounts | connector detail, GitHub page, Add connector |
| Tools | Built in, MCP servers for all projects, **one group per project**, on your server, **waiting for trust (per project)**, found in other apps, popular | **projects**, servers | Browser, Computer use (5 cards), server detail, Add server, import |
| Skills & extensions | one hub card (4 rows) | — | Skills, Subagents, Hooks, Packages (+ detail, install) |
| Permissions | Build commands (2), Runs without asking (4) | — | — |
| This Mac | Engine (4 rows) | — | — |
| Cloud | Your cloud (1 row → up to 9 rows connected) | agents up there | Connect sheet (2 tabs × 3 ways) |
| Outside agents | switch, Set up a client, Who has access | clients | consent sheets, activity |
| Backup | 1 row | — | — |

Settings outside the Settings window, for reference: the **project sheet** (how work is done, automations,
folders, instructions and memory, approval mode, PR news, trust, network, always allowed, check after edits) and the
**agent Setup** (what it can use, where you reach it, who it is incl. model/memory/learning, people, limits,
history). Those are the right homes for per-thing values; Settings should link to them, not repeat them.

## 3. Information architecture

### 3.1 Lists that grow with your things

- **Tools › "MCP servers in ‹project› only"**: one card per project with servers, and **"Waiting for trust"** lists
  projects again. Same problem the Permissions page had. Proposal: one row, "In projects: 5 servers in 3 projects ›",
  that pushes a list grouped by project. Waiting-for-trust becomes a count on that row (amber dot), and the Trust
  button stays in the pushed list. A project's own servers can also show in its project sheet.
- **Memory › What Piopio remembers**: About me, then one row per agent, then "From deleted agents". With 10 agents
  this is the longest card in Settings, and each agent's memory is already one click from its Setup (Memory · View).
  Proposal: About me ›, **Agents' memory ›** (one row: "6 agents · 120 facts", pushes the list), From deleted
  agents (only when there are any).
- **Cloud › agents up there**: fine while it's a handful; becomes a pushed list past ~5 with the Cloud redesign.

### 3.2 Thin pages (System group)

- **Backup** is one row. **This Mac** is one card. Both are "this Mac's copy of Piopio". Proposal: fold Backup into
  This Mac as a second card ("Backup: Back Up… / Restore…").
- **Outside agents** answers "who can use Piopio from outside?". That's a permission. Proposal: a third card on
  Permissions, "Other apps": the switch, who has access (each row → its grant), and Set up a client behind a row.
  Permissions then answers both "what runs without asking" and "who can reach it".
- **Cloud** stays its own page: connected it's already 6–9 rows and will grow (phones, Live View). It needs the
  redesign proposed earlier today (where it runs / always-on agents / what they can use), and it must offer **your
  own server** next to Cloudflare. Today, not connected, the card's title is **"Cloudflare"** and its subtitle says
  "…or on a machine you choose": the server option is invisible until you press Connect…, and gone once Cloudflare
  is connected.

### 3.3 One subject, many places

**GitHub (5 places):**
1. Connectors › GitHub connector ("Issues, pull requests and code": tools in conversations)
2. Connectors › GitHub sign-in row → GitHub page ("Pull requests, checks and cloning in Build")
3. GitHub page › "In conversations › GitHub's tools", which is the connector again
4. Cloud › "GitHub on your build machine"
5. Cloud › your server › GitHub on your server

1–3 should be **one row and one page**: "GitHub · signed in as X through gh", with two switches, "Build: pull requests,
checks, cloning" and "Conversations: issues, PRs and code". 4–5 are fine where they are (a different machine's
sign-in), but name them the same way ("GitHub on your cloud").

**Build (5 pages):** Build sessions' model (Models), Build commands (Permissions), Side conversations in Build
(Conversations), Open files in (General), Hooks (Skills & extensions), GitHub (Connectors). Spec 45 deliberately has
no Build page, and that's still right: a Build page would duplicate Models and Permissions. But two fixes follow:
- **When the Build area is off, Settings should hide Build's rows** (today nothing in Settings reads Areas: someone
  who only chats sees "Build sessions", "Build commands", "Side conversations in Build", Hooks, "Open files in").
- "Side conversations in Build" sits on a page named Conversations. Keep it there, but say why in the page summary
  ("…and how Build sessions split off side conversations" already does), or move it if Build ever gets its own page.

**Quick Chat:** the shortcut is in General, its model is in Models. Acceptable (each page answers its own question),
but General's Quick Chat row could show the model as its subtitle with a link: "⌥Space · DeepSeek V4.1 Flash".

**Agents:** "New agents" model (Models), learning (agent Setup, as of today), "Keep running when Piopio quits" (This
Mac, which really means "agents and automations keep running"). Say so in that row's title: "Keep agents running when
Piopio quits".

### 3.4 Things that may not belong in Settings at all

- **Areas** is the first card of General: a choice made once in onboarding, now taking the most-seen spot. Move it
  to the bottom of General (or under "Run setup again…").
- **"Found in other apps"** and **"Popular servers"** on Tools are suggestions, not settings: they push your own
  servers below the fold on a 560-pt window. Move both into the Add server sheet (a "Suggested" section), keep a
  one-line banner on the page when something new is found.
- **Popular servers › playwright** ("a browser the agent drives") competes with the built-in Browser listed right
  above it. Drop it from the suggestions, or explain the difference.

### 3.5 What spec 45 promised and isn't there

- Permissions › Runs without asking is missing **Computer use** (apps set to Always) and **Agents** (each agent's
  approvals) rows (§4.2). Agents are the main thing that acts without you; the card undercounts.
- General › **Voice ›** (42) is not built yet. Fine, but keep its slot in mind when General grows.

## 4. Bugs and stale copy (fixable now)

**Done 2026-12-13**, the same evening: all rows below. The Cloud card says "Not connected" until one is, and
its line names both ways; the Permissions caption is gone (the › on a row says it opens); the MCP rows say "Asks as
set in Permissions".

| Where | What | Fix |
|---|---|---|
| Connectors, nothing connected | **GitHub listed twice**: the connector ("Issues, pull requests and code") and the hard-coded sign-in row ("Pull requests, checks and cloning in Build") | One GitHub row (see §3.3) |
| Add MCP server sheet and server detail | "Follows your **Approvals** settings" (page renamed Permissions on 2026-12-01) | "Follows Permissions" |
| Engine, computer-tools.ts (×2) | "Settings › Computer use" | "Settings › Tools › Computer use" |
| Engine, host/server-state.ts (printed when a server starts) | "Settings › This Mac & cloud › Cloud › Your own server" | "Settings › Cloud › Connect… › Your own server" |
| Cloud, not connected | Card titled "Cloudflare" while it offers both | Two option rows (see §3.2) |
| Permissions | Caption "Each row opens the page where it's set", but Build sessions doesn't open anything | Caption off, or make the row open Models/Permissions help |
| Connectors | Gmail and Google Drive use the generic connector glyph; Gmail has no tagline | Their own tiles and taglines |
| Models, Images row | "With an OpenRouter key (above)" depends on the page order | "With an OpenRouter key" |

## 5. Simplicity and design

**Window size.** Settings is a fixed 820 × 560 window. Most pages scroll; on General the Updates rows start below the
fold, on Memory the Learning card does. Either make it resizable with a taller default (~720), or keep pages short
enough to fit (which §6 helps with).

**Explanations.** Several rows carry paragraph-length text: Backup's row subtitle is five lines, Past conversations
has a three-line fine print under a one-row card, Areas a three-line one, Computer use's header two. Keep the
subtitle to one line saying what the switch does; move the "how it works" into a `.help` tooltip or an (i) popover,
as Permissions' "Keep commands inside the project" already does.

**Row types.** There are five row styles with different heights: plain toggle (≈46), setting row with control
(≈46–54), list row with tile and chevron (≈56), "source" row with icon tile and count (52), hub row (70, Skills &
extensions). And about seven tile kinds: MemoryTile, LetterTile, InitialTile, ConnectorTile, EmojiTile,
ProviderGlyph, the Cloud/Engine 34-pt tiles. Proposal: two row heights (compact control row, navigational row with
tile), one tile component with a symbol/letters/emoji/brand variant.

**Header actions.** "Add provider", "Add connector", "Add server" are black (good: the one primary action). But
Memory's "Browse…" is black too, and browsing isn't the page's main action; Skills' "Browse pi.dev" is a toolbar
link; Cloud's "Connect…" is a black pill inside the card instead of in the header. Rule: the header holds the
page's add/connect action in black; anything else is a plain link or a row.

**Disabled switches.** "Search by meaning" shows an off, unusable switch with "Needs OpenRouter (or an OpenAI API
key) in Models". Better: no switch until it can work, and the subtitle as a link to Models.

**Wording.** Mostly consistent and plain. Watch the technology names creeping into titles (SR2): "MCP servers for all
projects", "pi packages". They're fine in subtitles.

## 6. Proposed map (10 pages)

| Group | Page | Holds | Change |
|---|---|---|---|
| — | **General** | App (appearance, Quick Chat with its model as subtitle, notifications, open files in), Updates; Areas at the bottom | Areas moved down |
| — | **Conversations** | Suggest replies; Side conversations in Build (hidden when Build is off) | Build rows follow Areas |
| Thinking | **Models** | Providers, Coding agents, Which model does what | — |
| Thinking | **Memory** | About me ›, Agents' memory › (one row), Search by meaning, Past conversations, Learning, Your data | agent rows → one pushed row |
| Abilities | **Connectors** | Your accounts; GitHub as one row and one page (Build + conversations) | GitHub merged |
| Abilities | **Tools** | Built in (Browser ›, Computer use ›), MCP servers for all projects, In projects › (one row), On your server | suggestions → Add sheet; projects → one row |
| Abilities | **Skills & extensions** | unchanged (Hooks hidden when Build is off) | — |
| Abilities | **Permissions** | Build commands; Runs without asking (+ Computer use, + Agents); **Other apps** (was Outside agents) | Outside agents folded in |
| System | **This Mac** | Engine, keep agents running, command line; **Backup** | Backup folded in |
| System | **Cloud** | Where it runs (Cloudflare or your server), always-on agents, what they can use | redesign |

The System group goes from four pages to two; no setting is lost; three lists that grew with your things become
single rows.

## 7. Suggested order

1. **Now, small:** the §4 table (GitHub twice, stale page names, Images copy, Gmail/Drive tiles).
2. **Settings follows Areas:** hide Build rows when Build is off. *Done 2026-12-13 (spec 45 SR6), Agents too.*
3. **Fold the thin pages:** Backup → This Mac, Outside agents → Permissions; update SettingsLink cases, Settings ›
   references in copy (`grep "Settings › Outside agents"`, 7 hits) and spec 45 §4. *Done 2026-12-13: Outside agents is a
   row on Permissions that pushes its page.*
4. **GitHub as one row/page** in Connectors. *Done 2026-12-14: Build is a status (on while signed in), conversations a switch.*
5. **Tools:** per-project groups → one row; suggestions → Add server sheet. *Done 2026-12-14: Found in other apps stays as the page's banner; playwright left the suggestions.*
6. **Memory:** agent rows → one pushed row. *Done 2026-12-14; From deleted agents moved onto that page too.*
7. **Cloud redesign** (already proposed; wait for the always-on work to settle). *Done 2026-12-14: direction A (two doors), docs/design/cloud.*
8. **Design pass:** row heights and one tile component; window size; shorter subtitles. *Done 2026-12-14 (spec 45 §8); Areas moved to the bottom of General.*

Steps 1–6 are each a few hours and independent; 7 and 8 are larger.
