# 45 · Settings architecture

Status: draft 2026-12-01, from the user ("Settings have grown a lot, and some pages are overloaded"). **Confirmed by
the user 2026-12-01:** SA1–SA9 as proposed, and the look of the design canvas (every setting in a boxed card,
including the project sheet's). Design: the canvas "Piopio Settings — new map" (claude.ai artifact
RGuAMXhX2HJr3Y1Fx6jVHz). This spec owns the whole Settings map; 07 §7's table is the old plan and points here.

Settings grew one page per feature: 12 pages today, and five more are promised by specs (Voice, Computer use,
Outside agents, Cloud › Server, phones). The pages follow how each feature was built (OAuth apps, MCP, pi packages),
not the questions people come with ("what can Piopio use?", "what does it do without asking me?"). This spec
regroups them around those questions, gives every setting one home, and sets rules so the map holds as features land.

## 1. What's there today

Sidebar (`SettingsView.Section.groups`): nine pages with no group, then **Extend** (two), then **Where it runs** (one).

| Page | Holds | Weight |
|---|---|---|
| General | Areas; Appearance, Quick Chat shortcut, Notifications, Open files in, Updates | 2 cards |
| Models | Connected providers (pages); Agents on this Mac (Claude Code, Codex); detected endpoint; Default model × 4 roles; Background work; Images | 6 cards |
| Connectors | Accounts → page: what it can do (Runs / Asks first / Off), calendars, where it's used, Disconnect | list |
| Chat | Suggest follow-ups; Side conversations (unrelated subject, propose follow-ups, wake this one) | 2 cards, 4 rows |
| Browser | Allowed and blocked sites, Block a site; Clear sign-ins and cookies | 2 cards |
| Memory | Search by meaning; About me (→ facts, share with, suggest facts, stored in, history), each agent's memory, deleted agents; Past conversations; Learning; Your data (export, rebuild index, erase) | 5 cards + 2 pushed pages |
| Approvals | Keep commands inside the project, Auto review; Projects → page: trust, commands' network, new sessions start in, the project's hooks, always allowed | 2 cards + project pages |
| Git & GitHub | GitHub sign-in (gh or token), and a line saying PR news is in project settings | 1 card |
| Backup | Back up / restore | 1 row |
| MCP servers | Found in other apps; servers by scope → page: Build and conversations toggles, tools | list |
| Extensions | Your hooks, Your skills, Your subagents, then installed pi packages → page | 4 lists on one page |
| This Mac & cloud | Local engine, keep running, command line, details and data folder; Cloud (Cloudflare, always-on agents) | 3 cards |

Promised elsewhere, with no page yet: **Settings › Voice** (42), **Computer use** (23 U1), **Outside agents** (41 MS0,
also called "Sharing & access" in 41 §2), **This Mac & cloud › Cloud › Server** (33) and **› Add a phone** (30 §9).

## 2. What's wrong

1. **One setting, two editors.**
   - A project's approval mode is "New sessions start in" in Settings › Approvals › the project and "New conversations
     start in" in the project sheet (`ProjectPage.swift` `how`). Same value, two names, two places.
   - "Chats suggest facts" (Memory › Learning) and "Suggest facts from chats" (Memory › About me) are the same
     `aboutMe.capture` switch.
2. **A project's settings are split in two.** The sheet (18 §19) has folders, approval mode, PR news, checks and way
   of working; Settings › Approvals has trust, network, rules, hooks and the approval mode again. Git & GitHub has a
   sentence sending you to the sheet for PR news.
3. **"What runs without asking" is on five pages.** Build commands (Approvals), connector capabilities (Connectors ›
   app), MCP tools in conversations ("Tools run there without asking", MCP › server), browser sites (Browser), and
   soon computer-use grants. Nothing answers the question in one place.
4. **Tools are split by how they're built.** Connectors (OAuth), MCP servers and Browser are all things the model can
   use; the conversation's tools panel (`ToolChoices`) already shows them together, but Settings sends "Turn on…" to
   two different pages depending on the kind.
5. **Extensions is four pages in one.** Hooks, skills and subagents you wrote, then packages you installed. Each is a
   full list with its own add sheet; the page scrolls through all four.
6. **Thin pages take a sidebar row each.** Git & GitHub (one sign-in), Backup (one row), Chat (four rows), Browser.
7. **Names clash or describe the plumbing.** "Agents on this Mac" (Claude Code, Codex) sits next to Piopio's own
   Agents; "Chat" while the app says "conversations"; "MCP servers" and "Extensions" name the technology.
8. **The groups don't group.** Nine pages with no header, then two one- and two-page groups.
9. **Links into Settings are strings.** `ToolChoices.openSettings("MCP servers")`, Overview's `settingsSection` and
   `UserDefaults "settingsSection"` all pass page titles. Renaming a page breaks them silently, and none can open a
   page inside a page (a connector, a project, a server).

## 3. Rules

These hold for every feature from now on; a spec that adds a setting names its place in §4's map.

- **SR1 · One home per value.** A setting about one thing (a project, an agent, a connector, a server) lives on that
  thing. Settings may list those things and link to them, never edit the same value a second time.
- **SR2 · Pages answer a question.** Each page is named for what you get ("Tools", "Permissions"), not for the
  technology behind it. The technology goes in a row's subtitle ("MCP · shared with the pi CLI").
- **SR3 · Size.** A page with one card folds into a neighbour. A page with more than five cards turns its parts into
  rows that push a page (the detail pattern from docs/design/settings), so the top of every page fits the window.
- **SR4 · Choices, then things.** On a page with both, the choices you'll change come first and the list of things
  you have comes after. *Exception (2026-12-13, the user):* Models lists providers first, under its Add provider
  button, since the roles pick from them.
- **SR5 · Typed links.** Settings opens from a `SettingsLink` value (page, and optionally the thing inside it), never
  from a title string. The compiler catches a renamed page.
- **SR6 · Settings follows Areas** (2026-12-13). A row or card that only acts in a hidden area hides with it, as the
  sidebar does; turning the area on brings it back, unchanged. With Build off: Build sessions' model, Side
  conversations in Build, Build commands and Build's line in Runs without asking, Hooks, and GitHub on the cloud's
  build machine. With Agents off: New agents' model and each agent's row in Memory. Values are kept; nothing is reset.

## 4. The new map

Four groups, 12 pages. Today's 12 plus the 5 promised would have been 17. *Since 2026-12-13, 10 pages: Backup folded
into This Mac and Outside agents into Permissions (SR3), from docs/settings-review-2026-12-13.md.*

| Group | Page | Holds | From |
|---|---|---|---|
| — | **General** | Areas; Quick Chat, Notifications, Open files in, Updates; **Voice ›** (pushed: shortcut, send when I let go, language, words) | General; Voice (42) |
| — | **Appearance** | Theme (seven, a tile each, with System, Light, Dark at its foot); Waiting on you colour; Text size; a preview beside them (2026-12-30, [themes](../design/themes/README.md)) | General's Appearance row |
| — | **Conversations** | Suggestions (Suggest replies); Side conversations in Build (unrelated subject, Offer work it notices, wake this one) | Chat (two "follow-ups" renamed 2026-12-13) |
| Thinking | **Models** | Providers and **Coding agents on this Mac**; then default model per role, Background work, Images | Models (providers first, 2026-12-13) |
| Thinking | **Memory** | About me ›, **Agents' memory ›** (one row since 2026-12-14: each agent's memory and deleted agents' on its page); Learning (chats suggest facts; each agent's switch is in its Setup › Memory, SR1, 2026-12-13); Past conversations; Search by meaning; Your data | Memory (duplicate switch removed) |
| Abilities | **Connectors** | Your accounts: Google, Microsoft, **GitHub** (one row and one page since 2026-12-14: its sign-in, gh or token, then where it's used: Build while signed in, and its tools in conversations and agents with what they may do) | Connectors; Git & GitHub |
| Abilities | **Tools** | Built in: **Browser ›** (sites, browsing data), **Computer use ›**; Added: MCP servers for all projects, **In projects ›** (one row: each project's servers and those waiting for trust, pushed), on your server, found in other apps, + Add server (popular servers suggested in its sheet since 2026-12-14) | MCP servers; Browser; Computer use (23) |
| Abilities | **Skills & extensions** | Four rows that push: Skills, Subagents, Hooks, Packages (with update count) | Extensions |
| Abilities | **Permissions** | Build commands (inside the project, Auto review); **Runs without asking**: one line per source with a count, each opening its page. No list of projects (2026-12-13, SR1): a line says they're in each project's settings; **Other apps › Outside agents ›** (pushed; its own page until 2026-12-13) | Approvals; 41 |
| System | **This Mac** | Local engine, keep running, command line, details, data folder; **Backup** (back up, restore; its own page until 2026-12-13) | This Mac & cloud; Backup |
| System | **Cloud** | Not connected: two doors (Cloudflare, your own server). Connected: status row (Update, ⋯), always-on agents, what they can use, your server's rows; phones later (docs/design/cloud, direction A, 2026-12-14) | This Mac & cloud › Cloud; 30, 33 |

### 4.1 Moves out of Settings (SR1)

- **A project's trust, network, always-allowed rules and hooks** move into the project sheet, in a new
  **Permissions** section beside "How it works". The sheet then has every project setting; Settings › Permissions
  lists projects and opens the sheet there. The approval mode keeps the sheet's name, "New conversations start in".
- **Git & GitHub's PR-news sentence** goes; the setting was already in the sheet.

### 4.2 Permissions › Runs without asking

The page's middle card answers "what can act without me?" by reading the settings the other pages own; it edits
nothing itself (SR1).

| Row | Count from | Opens |
|---|---|---|
| Build commands | Approval mode per project, Auto review | nothing (each project's settings, from the project) |
| Connectors | capabilities set to Runs (`connectors.json`) | Connectors › the account |
| Tools in conversations | MCP servers on in conversations | Tools › the server |
| Browser | sites allowed | Tools › Browser |
| Computer use | Always grants (when U1 ships) | Tools › Computer use |
| Agents | each agent's approvals | the agent's page |

## 5. Decisions

| # | Decision | Proposal |
|---|---|---|
| **SA1** | Where a project's settings live | All in the project sheet; Settings links to it (§4.1) |
| **SA2** | GitHub | A row in Connectors, not its own page |
| **SA3** | Browser, MCP servers, computer use | One Tools page, built-in first, added second; mirrors the conversation's tools panel |
| **SA4** | Approvals | Renamed Permissions, with the read-only "Runs without asking" card (§4.2) |
| **SA5** | This Mac & cloud | Split into This Mac and Cloud, since 30 and 33 make Cloud a full page |
| **SA6** | Voice | A pushed page in General, not a sidebar row |
| **SA7** | Names | Chat → Conversations; Extensions → Skills & extensions; Agents on this Mac → Coding agents on this Mac |
| **SA8** | Groups | none, Thinking, Abilities, System |
| **SA9** | Links | `SettingsLink` enum with an optional target (SR5); `settingsSection` strings kept only to read old values |

## 6. Building it

| Step | What | Done when |
|---|---|---|
| **ST0** · links and dedupe | `SettingsLink` replaces every string link (ToolChoices, Overview, Home, AgentViews); remove About me's duplicate switch; one approval-mode editor | `grep 'openSettings("'` finds nothing; Settings opens at a connector, server or project from Overview |
| **ST1** · the new sidebar | The four groups and renames; GitHub into Connectors; Browser and MCP into Tools; Extensions as four pushed rows; This Mac and Cloud split; Models reordered | Every row from §1 is reachable in the new map (checklist in the PR); captures of each page |
| **ST2** · Permissions | Project trust, network, rules and hooks in the project sheet; the Runs without asking card | Changing a connector to Runs shows in the card's count; Settings › Permissions › a project opens its sheet |

Voice, Computer use and Outside agents land in their places when their own specs ship.

## 7. As built (2026-12-01)

ST0–ST2 are built in one change. Captures with the faux model were checked for every page, the project sheet opened
at its Permissions, General, and an agent's Setup (it shares the boxed rows).

- **Boxes.** `settingsRows()` (every `ListCard`) is a box now: card fill, radius 10, a 0.5 hairline, rows padded 14
  inside. It was hairlines above and below (grey 10e). The agent's Setup and General's Areas share it and got boxes too.
- **Links.** `SettingsNavigation.swift` holds `SettingsPage` (the sidebar and its groups), `SettingsTarget`,
  `SettingsLink` and `SettingsRouter`; `openSettings(.tools, .browser)` replaces every string and the
  `settingsSection` notification and default. A page takes its target when it appears (`router.take`). Targets built:
  a connector, GitHub, the browser, an MCP server, Skills/Subagents/Hooks/Packages, About me. Overview's setup map
  linked to a connector or server by id (removed 2026-12-21, 34 OV12). PIOPIO_DEMO_SETTINGS_SECTION still takes the old page names.
- **Permissions.** Build commands, then Runs without asking with four rows: Build sessions (Auto-edit and Full auto
  projects; no page to open), Connectors (capabilities set to Runs), Tools in conversations (global MCP servers on in
  chats) and Browser (allowed sites). **Agents** and **Computer use** rows wait: agents' approvals have no summary
  call yet, and computer use isn't built. A project row closes Settings and opens the project sheet at Permissions
  (`<id>|permissions`).
- **Project sheet.** Every section is boxed: Folders, Instructions and memory, How it works (approval mode, PR news,
  check after edits), How work is done here, Permissions (trust, commands' network as a segmented control, always
  allowed, hooks), Automations. Settings › Approvals › the project is gone.
- **Connectors and GitHub.** GitHub's sign-in is a row (Connected when signed in, else Not connected) that opens its
  page. Once the GitHub *connector* is connected, that account is GitHub's only row and its page links to the
  sign-in ("Manage…"); GitHub's page offers the connector ("GitHub's tools · Connect…") until then.
- **Tools.** Built in (Browser, with its sites count; its page has the sites and browsing data), then MCP servers by
  scope, found in other apps and popular servers.
- **Skills & extensions.** Four rows with their items and counts (Packages shows its updates); each opens a page with
  a back link. Extensions' page is Packages.
- **Models.** "Which model does what" (four roles, Background work, Images), then Providers with the Keychain line,
  the detected endpoint, and Coding agents on this Mac.
- **Memory.** About me's "Suggest facts from chats" is gone; Learning keeps the switch.
- **Outside agents.** Spec 41 MS0 built its page (`OutsideAgentsPane`) the same day without a way in; it's in System,
  between Cloud and Backup, so the sidebar has 12 pages.
- **Copy.** Messages that named old pages now say Settings › This Mac, Cloud, Conversations, Tools, Connectors ›
  GitHub or the project's settings, in the app and the engine.

## 8. Settings review, 2026-12-13/14

`docs/settings-review-2026-12-13.md` (local) took stock after a month of growth; all eight of its steps are built.
§7 above is the first build; where it differs, this section and the §4 map win.

- **Lists of your things became one row each** (SR1): Permissions lists no projects, Tools has one "In projects ›"
  row, Memory one "Agents' memory ›" row, and each agent's learning switch is in its Setup › Memory.
- **Twelve pages became ten** (SR3): Backup is a card on This Mac, Outside agents a row on Permissions.
- **Settings follows Areas** (SR6), **GitHub is one row and one page** in Connectors, **Cloud** is direction A of
  docs/design/cloud, and **Models** lists providers before the model per role.
- **Design.** One `SettingsTile` (symbol, letters or an agent's avatar; 34pt in a row, 48 on a detail page) that
  every named tile draws through; two row heights, 46pt for a row with a control and 56pt for a row with a tile; the
  window opens at 860 × 720 and resizes (820 × 560 the least); one-line subtitles, the rest in a tooltip; no switch
  that can't be turned on (Search by meaning offers "Set Up in Models…" instead); one black button per page, Add.
