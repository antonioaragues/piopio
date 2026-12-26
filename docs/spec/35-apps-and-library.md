# 35 · Apps and the Library: visuals that stay live, and one place for what Piopio makes

Status: draft 2026-11-22, from a conversation with the user. The user asked for the Library as a section of its own,
with pins kept there instead of the sidebar's Pinned (AL1, AL9). The other decisions are proposed and still need
confirming (§12). **L1 (the Library) built 2026-11-22 (§13); L2 (apps on files, §14), L3 (changing an app, §15) and L4's first part (the calendar as a source, §16) built the same day; L4's second part (Piopio's own numbers as a source, §18) built 2026-11-24; the rest of L4 (tool and script sources, the timed refresh, Make an app of this…, §20) built 2026-11-30**. **Installing an app on the Mac (§19, L6) proposed 2026-11-25, parked 2026-11-30: out of the launch.** Mockup: [docs/design/apps](../design/apps/Apps.html), which includes a clickable
prototype. This spec continues [25](25-visuals.md): VS3 (saved visuals are files), VS4 (the engine records and the
app draws), VS5 (no network) and VS7 (a visual talks back only on your click) all still hold.

**The idea:** an app is a saved visual plus a list of where its data comes from. Piopio reads those sources and hands
the result to the page, so the page never reaches out. The Library lists everything Piopio and your agents make,
wherever the file lives, and pinned items go at the top of the Library.

## 1. Why

- **A visual is a snapshot.** The data is written into its HTML (25 §4.4: "a visual that needs data gets it in its
  HTML"). "Chart my spending" drawn today is wrong tomorrow. Asking again means a model rewrites the whole page, so it
  costs tokens and comes back looking different each time.
- **What Piopio makes gets lost.** A chat's files are in its own folder under `~/Library/Application Support/Piopio/
  scratch/`. A project's files are in that project. An agent's files are in `~/Piopio/Agents/<name>/files/`. A
  visual you didn't save exists only in the transcript. To find "the gas comparison from Saturday" you have to
  remember which conversation made it.
- **The direction others are taking.** Apps you keep and customize are where agent platforms are heading
  ([the "Agent platform 2027" memo](https://x.com/john_ssuh/status/2124336124172935336), Claude's artifacts you can
  install, Cowork with customization). Piopio already has the hard parts: a sandboxed web view (25), read-only
  connector tools (12), codemode, automations (27) and Piopio's own numbers (34).

## 2. The experience

**An app**
1. In a project you ask "Chart my spending by category from expenses.csv". A visual card appears, as it does today.
2. The card has a new button, **Keep**. Its popover shows the name, what the app will read (`data/expenses.csv`),
   when it refreshes (when you open it and when the file changes, with no model), where it will be saved, and a
   **Pin it in the Library** checkbox, ticked by default. Nothing is written until you click Keep.
3. Piopio takes one short turn to rewrite the visual so it reads its data instead of carrying it. It saves the file
   and says so in the answer.
4. The app opens as a page in the content card. Piopio's toolbar is above it: the name, "Updated 10:42",
   **Refresh**, **Sources**, and ⊘ for offline. Next to it is a conversation about the app.
5. You ask for a change ("Split it by month and add a budget line at 1.100 €"). The model edits the file, the page
   reloads, and the edit is a checkpoint like any other (Undo).
6. When `expenses.csv` changes, the app redraws without running a model.

> **Since §14 (2026-11-22, built):** steps 2 and 3 are replaced. The card's header has **Make app**, not Keep. It
> sends a message and the model calls `make_app`; nothing is written until you allow it on a card that names what the
> app reads and where it's saved (§17). There is no "Pin it in the Library" checkbox: pinning is only for finding it.

**The Library**
1. **Library** is a sidebar row under Automations, with your pinned items indented beneath it.
2. Its page has a **Pinned** shelf of tiles, then everything else by day. You can filter by kind and by place, and
   search.
3. Clicking a row shows a preview: the file, the conversation that made it, who made it, when, and how many versions
   git has. It has **Open**, **Pin** and **Show in Finder**.

## 3. Apps

### 3.1 The file

An app is one `.html` file with a manifest at the top:

```html
<script type="application/json" id="piopio-app">
{
  "title": "Spending",
  "sources": {
    "expenses": { "file": "data/expenses.csv" },
    "week":     { "tool": "calendar_events", "args": { "days": 7 } },
    "bills":    { "script": "bills.js", "tools": ["gmail_search"] },
    "spend":    { "piopio": "stats.spend", "args": { "groupBy": "agent", "range": "month" } }
  },
  "refresh": { "onOpen": true, "onChange": true, "every": "1h" }
}
</script>
<script type="module">
  piopio.onData(({ expenses, week, bills, spend }, { updatedAt, stale }) => draw(...));
</script>
```

- **Where it's saved:** in a project, in the project's folder (`apps/` by default). Elsewhere, in `~/Piopio/Apps/`,
  next to `~/Piopio/Agents/`. A script source sits beside its app (`apps/bills.js`).
- **The rest is a visual:** the same tokens, libraries, CSP and `piopio.send` / `piopio.prefill` as 25 §4. The only
  new thing in the wrapper is `piopio.onData`.
- **It's still a file:** git, checkpoints, the file viewer and Finder all work on it. If you open it in another
  browser it draws its last cached data, or "Open in Piopio to see live data" when there is none.
  *(Since §14: opened anywhere else, the file shows "Open in Piopio to see live data". The cache lives in the
  engine's folder, not in the page.)*

### 3.2 Sources

| Kind | Reads | Runs a model | Refreshed by |
|---|---|---|---|
| `file` | A file in the app's project, or under the app's own folder: CSV, JSON, Markdown or text. Its parsed rows or text go to the page. | No | Opening it, the file changing, the timer |
| `tool` | One connector or MCP tool with fixed arguments. It must be a **read** tool (12's `access: "read"`, MCP's `readOnlyHint`). | No | Opening it, the timer |
| `script` | A small JavaScript function in codemode's sandbox that calls only the tools listed in the manifest, all of them read tools, and returns JSON. The model writes it once. | No | Opening it, the timer |
| `piopio` | Piopio's own numbers: 34's `stats.*`, automation runs, agents and their status. | No | Opening it, the timer |

> **Since §16 (2026-11-22, built):** a calendar isn't read through the generic `tool` source. Calendar sources are
> their own kind (`"week": { "calendar": "this_week", "accounts": […] }`), read by the engine directly, with no model.
> `file` (§14), calendar (§16) and `piopio` (§18) are built; `tool` and `script` since §20 (2026-11-30).

There's no source that asks the model on each refresh. Work that needs a model belongs in an automation (27), which
can write a file that an app then reads. That keeps "refreshing costs nothing" true, and it keeps everything that
spends money in Automations, where 34 counts it.

A source has limits: 10 s per read, at most 2 MB of JSON per source, and a script may make at most 20 tool calls.
When a source goes over, it fails (§3.5).

### 3.3 Refresh

- **`onOpen`:** when the page is shown, if the last read is older than a minute.
- **`onChange`:** `file` sources are watched like folder watches (`watchers.ts`), with the same settle delay.
- **`every`:** at least `15m`, and only while the app is pinned. It's an automation with no model (27): it appears in
  Automations as "Refresh *Spending*", with its runs and $0. Unpinning pauses it.
  *(Since §14 and §16: pinning is only for finding it. Refreshing on a timer is kept apart from Pin, as a setting of
  its own; it isn't built, §18.)*
- **Refresh** in the toolbar reads everything now.

The last result of each source is cached in the engine's data folder (`apps-cache/<hash of the path>.json`), not in
the project, so git stays clean. An app opens straight away with that data and then refreshes.

### 3.4 Allowing sources

- **Keep allows them.** The popover lists every source, and clicking Keep allows that list.
- **A different list asks again.** If an edit adds a source or changes a tool or its arguments, the app keeps
  drawing the last version you allowed and shows a banner: "This app now also wants to read *Gmail attachments*",
  with **Not now** and **Allow**. A source is never added silently.
- **Allowed by content, not by name.** What's allowed is the manifest's sources. Changing only the page (layout,
  colours, a new chart) asks nothing.
- **Read only, always.** A write or destructive tool can't be a source at all; the manifest is refused with the
  reason. Acting on data stays in a conversation or with an agent, where approvals live. An app's button can only put
  words in the composer (`piopio.prefill`) from your click.

### 3.5 When a source fails

The app keeps the last good data, and the toolbar says what happened in amber ("Calendar didn't answer at 11:00"),
with the one fix that would help: Sign in again, Retry, or Open the file. `onData` receives `stale: ["week"]` so the
page can grey that part out. A pinned app whose timed refresh fails three times in a row gets the blue dot on its row
under Library.

### 3.6 The app page

- **Toolbar** (44 pt, in the card): ◫ and the title, then "*project* · Updated 10:42", then Refresh, Sources
  (a popover listing each source with its last read and size, the refresh rule with its cost, and Edit…), ⊘ (offline,
  tooltip "This page can't reach the internet"), and ◧ to show or hide the conversation.
- **The app** fills the card at full width and scrolls. It's live while it's shown (25 VS8: one web view per open app).
- **The conversation about it** is a right panel, 300 pt wide, open the first time and remembered after. It's a
  normal conversation in the app's project (or a chat, for apps in `~/Piopio/Apps/`) with the app file attached as
  context. Its prompt says to edit that file and to keep the manifest unless you ask. Each edit reloads the page.
  *(Since §15, built: the panel is 360 pt wide and is called **Ask or change**; its conversation is made when you
  first write in it.)*
- **Keep from any visual card:** Keep is in the card's header next to Open, Save… and Copy HTML. Save… stays as a
  plain snapshot, which is still useful for sharing.
  *(Since §14: the card's header has **Make app**, which replaces Keep.)*

### 3.7 Making an app on purpose

Besides Keep, you can ask for one directly ("make me an app that shows this week's calendar and the bills due"). The
model calls `make_app({ title, html, sources, refresh, folder? })`. That shows the same Keep popover as a card in the
answer, and nothing is saved until you click Keep. Overview › Spend gets **Make an app of this…**, which opens a
conversation with the question already written (34 stays native; the app reads `stats.spend`).

## 4. The Library

### 4.1 What it is

It's an index of files, not a store: each item is a file where it already lives (25 VS3, 18 CF4). The index is
`<home>/library.json`, with each item's path, kind, the note on it, where it came from (conversation, project or
agent), who made it, when, and whether it's pinned. It lists files but never moves or copies them.

### 4.2 What goes in

Items are added on their own:

| Comes in | When |
|---|---|
| **Apps** | When kept or made (§3) |
| **Files handed over** | Every file in a `present_files` call, from a conversation, a Build session or an agent. That's the signal that "this is for you", and it keeps code out: Build writes many files but hands over few. |
| **Files written in a conversation's folder** | Files a chat writes in its own folder, of a kind meant to be looked at (pages, documents, data, images, slides), even if never presented |
| **Saved visuals** | Save… on a card |
| **Visuals not saved** | Every `show_visual` card, marked "in a conversation", with **Keep** and **Save…**. *(Since §14: **Make app** replaces Keep.)* Drafts replaced in the same turn (25 §3.4) aren't listed. |

You can also add or remove items yourself:
- **Add to Library** is in the ⋯ menu of any file card, in the file viewer, and in Build's file tree.
- **Remove from Library** hides an item and leaves the file where it is.
- **Move to Trash** is a separate, confirmed step, and it uses the Finder Trash.

**Notes:** when Piopio makes a file it writes a one-line note on it, the way agents do with `note_file` (06 §14), so
the list and search can say "Gas offers from Iberdrola, Naturgy and Repsol, compared". The note is generated on the
Library's utility model when `present_files` didn't give one.

**Kinds:** App, Document (`.md`, `.pdf`, `.docx`, `.txt`), Page (`.html` that isn't an app), Visual (a card, or a
saved visual), Image, Data (`.csv`, `.json`, `.xlsx`), Slides.

### 4.3 The page

- **Where:** the sidebar row **Library** (▥), after Automations, and ⌘K ("Library", or an item's name).
- **Title row** (the sections' frame, [docs/design/sections](../design/sections/README.md)): "Library", "Kept from your
  conversations and agents" and **Add File…**.
- **Filters:** a chip per kind there is (All · Apps · Documents · Pages · Visuals · Images · Data); on the right, a place
  picker as plain text ("All places", a project, an agent, Conversations) and search.
- **Nothing yet:** "What we make will be kept here", the four kinds as grey shapes, and a place to drop a file you have,
  or Add File…. There's nothing to ask for here, so there's no box to write in.
- **Pinned shelf:** large tiles, four per row where they fit, each a thumbnail with the name and the kind under it, with
  "changed Sat" when it changed. A click selects one; a double click opens it.
- **Everything else:** grouped Today / Yesterday / Earlier this week / by month. Each row has its icon, name and kind
  (plus "● pinned" or "in a conversation" where it applies), where it is, who made it, and when. Hovering a row
  shows Open · Pin · ⋯ (Show in Finder, Open the conversation, Copy path, Remove from Library, Move to Trash).
- **Preview** (290 pt, when a row is selected): a thumbnail, the name, the note, then Kind and size, File (the path),
  Made in (a link to the conversation), By, and Changed (with "3 versions in git" when it's tracked), then Open, Pin
  and Show in Finder.
- **Opening an item** opens apps as their page (§3.6), visuals in their conversation, scrolled to the card, and
  files in the file viewer (25 §7 for HTML).
- **Thumbnails** come from 25's snapshot for visuals and apps, Quick Look for files, and a glyph otherwise. They're
  cached with the index.

### 4.4 Pins

- **Any item can be pinned.** Apps are the usual ones.
- **Pinned items** go on the shelf, and the five most recent pins show under Library in the sidebar. The rest stay
  on the shelf. You can drag to reorder both.
- **The sidebar's Pinned section** stays for conversations and agents (18 CF27). Apps and files go only under
  Library.
- **Unpinning** an app pauses its timed refresh (§3.3).
  *(Since §14 and §16: pinning is only for finding it; the timed refresh is kept apart from Pin.)*

### 4.5 Agents, the cloud and the phone

- **An agent's files** go in the Library when it hands them over (`present_files`). Files you sent the agent stay
  on its page (06 §14 FL2), since you made those, not the agent.
- **Cloud items:** a cloud conversation's or cloud agent's files appear once they sync to the Mac (30 K-phases).
  Until then the Library covers This Mac only.
- **The phone (30's Piopio app):** it shows the Library and draws apps from their HTML and cached JSON. It refreshes
  them through the Mac when the Mac is reachable, and otherwise shows the cached data with "as of 10:42".

## 5. Safety

- **The page is still offline** (25 §5): no network, no files, and no channel back except your click. `onData` only
  goes into the page. The worst an app can do is still to look wrong.
- **Data that reaches the page** was read by the engine from sources you allowed, using read tools only. A visual
  made from a hostile page still can't send anything anywhere.
- **Scripts** run in codemode's sandbox, with only the tools their manifest lists. They have no `fetch`, no file
  system, and nothing beyond the listed tools.
- **Prompt injection through data:** source data reaches the page, not a model. A model sees it only when you ask
  the app's conversation about it, and then it's ordinary tool output.
- **The Library index** holds paths and notes, not file contents. It never sends anything anywhere (01 principle 5, no
  telemetry).

## 6. Under the hood

**Engine**
- `library.ts`: the index (`library.json`). It's fed by `present_files`, writes in chat folders, `show_visual`,
  Save…, Keep and `make_app`. It notices a file being moved or deleted when it lists, and keeps a missing item for 30
  days marked "File missing", with **Locate…** and **Remove**.
- `apps.ts`: parses and validates a manifest, reads the sources (the file reader, `connectors` for tools, codemode
  for scripts, `stats.*` for Piopio), caches the results, watches files, and registers the model-free automation for
  `every`.

**Protocol**

| Method / event | Does |
|---|---|
| `library.list { kind?, place?, query?, cursor? }` | Items with their thumbnails' refs |
| `library.add / remove / pin / unpin / reorder` | What the page and menus do |
| `app.open { path }` | The manifest, the cached data and whether the sources are allowed |
| `app.refresh { path, source? }` | Reads now; answers with the data, or what failed |
| `app.allow { path, manifestHash }` | Allows the current list of sources |
| `app.data` (event) | New data for an open app, from a file change or the timer |
| `library.changed` (event) | The index changed |

> **Since §14's "L2 as built" (2026-11-22):** the methods are `apps.*` rather than `app.*`, because `app.tool` is
> already the engine asking the Mac app. §14 lists `apps.open`, `apps.refresh`, `apps.close`, `apps.allow` and
> `apps.data`; §15 adds `apps.conversation` and `apps.undo`; §16 adds `apps.revoke`.

**App:** `LibraryPage.swift`, `AppPage.swift` (the toolbar, the visual's web view with `onData`, and the panel
conversation), a Keep popover on `VisualCard`, and the sidebar row with its pins.

## 7. Where it touches other specs

| Spec | Change |
|---|---|
| 25 Visuals | Keep on the card; `piopio.onData` in the wrapper; §10's "Editing a visual in place" happens here, through the app's conversation |
| 27 Automations | A trigger with no model, "Refresh *app*", kind `app.refresh`, $0, shown like the others |
| 34 Overview | Make an app of this… on Spend; `stats.*` open to apps; Activity counts apps and Library items |
| 06 Agents | `present_files` also adds to the Library |
| 18 Conversation first | A sidebar row, Library, after Automations; Pinned stays for conversations and agents |
| 12 Connectors | The read access mark decides what can be a source |

## 8. Phases

| # | Delivers | Done when |
|---|---|---|
| **L1 · Library** | The index, fed by `present_files`, chat-folder writes, visuals and Save…; the page with kinds, places, search and preview; Pin and the sidebar row; Remove, Move to Trash, File missing | Last week's mockups, a chat's CSV and an agent's PDF are listed with where they came from, and pinning one shows it under Library |
| **L2 · Apps on files** | The manifest, `file` sources, `onData`, Keep and its popover, the app page, the cache, `onChange` | Keep on a chart of a CSV makes an app that redraws when the CSV changes, without a model turn |
| **L3 · Changing an app** | The app's conversation panel; edits reload it; checkpoints | "Split it by month" changes the app in one turn, and Undo brings the old one back |
| **L4 · Services and Piopio** | `tool`, `piopio` and `script` sources, allowing and re-allowing, failures, `every` as a model-free automation, Make an app of this… | "This week" reads Calendar and Gmail hourly at $0; a changed source waits for Allow |
| **L5 · Elsewhere** | The phone draws apps and the Library; cloud items once they sync | An app pinned on the Mac opens on the phone with its last data |
| **L6 · Installed apps** (§19, parked: after the launch) | Install on Mac…: an app of its own in `~/Applications/Piopio Apps/`, with its own window, Dock icon and ⌘Tab entry | An installed app opens from the Dock with Piopio quit and redraws when its file changes |

L1 is useful alone and doesn't need apps. L2 is the smallest version of apps.

## 9. Not in this spec

- **Apps that write.** A source never writes, and there's no `piopio.call(tool)` from the page. If it's ever wanted,
  it would go through MCP Apps' bridge with per-call approvals (09 D6), not through the Library.
- **Sharing an app** with someone else. Save… and export still give a portable snapshot.
- **A gallery of apps** to install. Your own apps and the ones Piopio makes come first.
- **Apps as Piopio's own pages.** Overview, Settings and Home stay native (01 principle 1).

## 10. What you see, in short

You ask for a chart and click Keep, and it becomes an app that stays current, costs nothing to refresh, and changes
when you ask. Everything Piopio and your agents make (apps, mockups, documents, spreadsheets, images, visuals) is in
the Library, which says where each item came from. What you use often is pinned there and under Library in the
sidebar.

## 11. Not verified

- That `present_files` plus chat-folder writes catch most of what you'd want listed, and not too much. To check, run
  it against a month of real sessions.
- That models write `onData` apps reliably without a worked example, and keep the manifest intact when editing the
  layout.
- Quick Look thumbnails from the engine's side, and their cost for a Library of a few hundred items.
- Codemode's sandbox as a script runner outside a session (it's a pi extension today).
- How 30's cloud sync carries file items.

## 12. Questions

| # | Question | Proposed |
|---|---|---|
| AL1 | A section of its own for what Piopio makes, with pins kept there | **Yes** (the user, 2026-11-22) |
| AL2 | Name: Library, Files, Made, Artifacts | Library |
| AL3 | Is it an index of files where they live, or a store of copies? | An index (25 VS3) |
| AL4 | What comes in on its own: `present_files`, chat-folder writes, visuals, apps; Build's other writes stay out | As proposed |
| AL5 | Do unsaved visuals from conversations show in the Library? | Yes, marked, with Keep |
| AL6 | Name: App, View or Board; and the button: Keep | App, Keep *(Since §14: the button is **Make app**; it replaces Keep.)* |
| AL7 | A source that asks the model on each refresh? | No; that's an automation writing a file the app reads |
| AL8 | Where apps live outside a project | `~/Piopio/Apps/` |
| AL9 | Pins: on the Library's shelf, with the five most recent under Library in the sidebar | **Yes** (the user, 2026-11-22) |
| AL10 | The timed refresh: shortest interval, and only while pinned | 15 min, only while pinned *(Since §14 and §16: pinning is only for finding it; the timed refresh is kept apart from Pin.)* |
| AL11 | Does the app's conversation open by default? | The first time, then remembered |
| AL12 | Does Overview become an app? | No, it stays native; it's the first `piopio` source |
| AL13 | Can an app be installed on the Mac, with its own window, Dock icon and ⌘Tab entry? | **Yes** (the user asked, 2026-11-25); §19 |
| AL14 | A real Mac app of its own, or a launcher that opens the app in a Piopio window (Piopio's Dock icon)? | Its own app, a client of the engine (§19.3). A launcher is simpler but doesn't feel installed: it has no Dock icon or ⌘Tab entry of its own |
| AL15 | Where installed apps go | `~/Applications/Piopio Apps/`, so they need no admin password and stay together |
| AL16 | The icon: the app's picture, or a glyph and a colour | The picture by default, either one to choose |
| AL17 | Can the installed window allow a new source, or only Piopio? | The window too: its card says exactly what is read, as in Piopio |
| AL18 | Can the installed app be used to change the app? | No: **Ask or change** opens it in Piopio, where its conversation and Undo are |

## 13. L1 as built (2026-11-22)

**Engine.** `library.ts`:
- **The index** is `library.json` in the engine's home. Each item is stored with a key (`file:<path>`, or
  `visual:<kind>:<id>:<conversation>:<call>`), its kind, name, path, note, when, how it came in (presented ·
  written · visual · added), where it came from and who made it. The file also holds the pins in order and what you
  removed.
- **How it fills:** `LibrarySearch` is search with the Library listening. It reads the same items search indexes:
  a whole conversation when it's opened, re-read or backfilled at start, and one item as it changes. So the engine's
  start-up search backfill (which covers agents' conversations and runs too) also fills the Library from history,
  with no pass of its own. The session manager turns search's key into where an item came from (`libraryOrigin`):
  the conversation, its title, Piopio or the agent, the project's folder, and a chat's own folder.
- **What comes in:**
  - every file of a `present_files` call that was found;
  - files a chat writes in its own folder (pages, documents, data, images, slides; not code, not hidden files);
  - every `show_visual` that wasn't replaced. A fix replaces its draft by title within a turn, whether the whole
    conversation is read at once (`replacedVisuals`) or one item at a time (the turn starts at your message).
- **Where it came from:** the first conversation to bring a file in keeps it. A later handover only adds a note it
  lacked, and the conversation's title follows renames.
- **What leaves:** re-reading a conversation drops visuals it no longer shows, and deleting one drops its visuals.
  Its files stay listed.
- **Protocol:** `library.list`, `library.pin`, `library.reorder`, `library.remove`, `library.add` and
  `library.relocate`, plus the `library.changed` event, which is sent at most every 300 ms.

**App.**
- `LibraryPage.swift`: the page (title, search, kind chips for the kinds present, the place menu, the Pinned
  shelf, groups Today / Yesterday / Earlier this week / by month), rows with hover actions (Open, Pin, ⋯), the
  preview, the context menu, Move to Trash with a confirmation, and Locate… with an open panel.
- `MainSidebar.swift`: the Library row after Automations, with the five latest pins under it. A pin opens its item.
- ⌘K: "Library", and items by name once you've typed two characters.
- `PIOPIO_DEMO_LIBRARY=page|preview|<name>` for captures.
- The Swift type is `LibraryEntry`, because SwiftUI already has a `LibraryItem`.

**Different from §4:**
- **Thumbnails:** Quick Look only for images, pages, PDFs and slides. Text, data and Word files came out as blank
  pages at these sizes, so they show their kind's glyph.
- **The title** is 28 pt like Automations', not 20 pt as in the mockup.
- **The place menu** also has "Added by you".

**Checked (first pass).**
- **Engine tests** (`library.test.ts`, 13): handovers with their note and origin, the first origin kept, missing
  files skipped, a chat's writes but not code or hidden files, drafts replaced within a turn and not across turns,
  re-reading, pins and removals across a restart, Add bringing a removed file back, Locate… keeping the pin,
  forgetting a deleted conversation, kinds, renamed conversations, and filling through search. The whole engine
  suite passes (296).
- **Swift test:** decoding the list.
- **In a copy of the app**, with a seeded `library.json`: the page, the preview, and a missing file (red path,
  Locate…, Remove), with pins in the sidebar.
- **Fed live by the scripted model**, in a chat that wrote `lisbon.md`, drew a visual twice with the same title and
  then handed the file over: one document noted "The Lisbon plan", and one visual.

**Not checked:** clicking Open, Show in Finder, Move to Trash and Locate… for real; ⌘K; dark mode; an agent's
handover from a real agent; a Library of several hundred items.

**Second pass (2026-11-22, the same day): what L1 had left out.**
- **Show in Library:**
  - **Where:** in a file card's menu, in the file viewer sheet (chats, files you sent) and Build's file viewer (a
    books icon), and in Build's file tree (a row's context menu, with Open and Show in Finder).
  - **What it does:** `library.add` lists the file, or brings it back if you'd removed it, and the Library opens
    with it selected. That's how you add any file by hand.
  - **How the Library selects it:** a pin, ⌘K and Show in Library set `libraryFocus` on the engine controller,
    which the page takes when it shows. The notification it replaced could arrive before the page existed.
- **Reordering pins:** drag a pin onto another, on the shelf or in the sidebar. It takes that one's place.
- **Visuals:**
  - **Kept:** the engine keeps a copy of each listed visual's HTML in `library-visuals/<id>.html` (gone with the
    visual) and serves it with `library.visual`.
  - **Picture:** the app draws it once off screen, as the visual check does (`VisualChecker`, one at a time), and
    shows it whole, with a margin.
  - **Open:** shows the visual large in the visual sheet. What its buttons send or fill in goes to its
    conversation's composer.
  - **Open the Conversation:** scrolls to the card in a chat or a Build session. An agent's opens the agent.
- **Notes:** a new text file (Markdown, text, CSV, TSV, JSON, HTML) that comes without a note gets one line from the
  utility model, read from its first 3,000 characters. The cost goes to the conversation that made it. It runs one
  at a time, at most 20 an hour, and only for files made from now on, not your history.
- **Missing files:** a file missing for 30 days leaves the Library, and its pin goes with it. One that comes back
  before then is listed as before.

**Checked (second pass).**
- **Engine tests:** 16 in `library.test.ts`. They add visuals' HTML kept and dropped, notes (only new text files
  without one), and missing files leaving after 30 days or forgiven when they come back. The whole engine suite
  passes (300).
- **In a copy of the app:** a scripted chat drew a bar chart and handed over `plan.md`, and the Library showed the
  chart's picture in its row and preview.

**Not checked:** dragging pins, Show in Library from each place, opening a visual large or at its card, and notes
from a real utility model, all by hand; dark mode.

**Third pass (2026-11-22): fixes from a review.** Another agent reviewed L1 and reproduced the first three bugs
below; the rest it found in the code. All were real.
- **Locate… held.** A file's earlier paths are kept as aliases. When the conversation hands over the old path
  again, re-reading it or restarting finds the same item with its pin, not a second one marked missing.
- **Visuals stay current.** A visual's copy is compared by content, not size. Each visual carries a `version` (a
  hash of its HTML) that its picture is cached by.
- **Notes follow the agent's choice.** A file from an agent gets its note the way the agent would choose
  (`models.utility` on its default model's provider). With `off` there is no call at all. A conversation's note
  uses that conversation's model.
- **Hidden folders stay out.** What a chat writes under any hidden folder (`.cache/`, `.piopio/`) isn't listed.
  `present_files` and Add to Library still list anything.
- **Save… is linked.** Saving a visual from its card reports an error if the write fails. On success it tells the
  Library (`library.saved`), so the visual keeps its conversation and pin and now has a file. A later handover of
  that file finds the same item. If the file goes, the visual is listed as unsaved again; it never leaves for being
  missing.
- **Opening says what it does.** From the Library, a visual's buttons fill in its conversation's composer (after
  anything already there) and don't send. The sheet says which conversation. Open the Conversation reaches the
  exact place: a chat's or a Build session's card, or an agent's run or person's conversation.
- **Rows tell files apart.** Two lines, the name and then the note (or the kind), with "by <agent>" when the place
  doesn't say it. The By column is gone. Markdown and text files show their heading and first lines, and CSV and
  TSV files their first rows, in tiles and the preview, instead of a glyph.
- **Add vs Show.** File cards, both viewers and Build's file tree say "Add to Library" when the file isn't in it
  and "Show in Library" when it is. The page has **Add File…**, in the header and the empty state.
- **Filters and loading.**
  - The preview shows only what the list shows.
  - An active kind keeps its chip even when nothing of that kind is left.
  - **Clear Filters** appears when nothing matches.
  - A first load that fails offers **Retry**.
  - The page reads the Library again when it appears and when the app comes back to the front, so files moved
    in Finder show as they are.
- **Removing can be undone.** "Removed … · Undo" shows for six seconds. **Removed · N** at the end of the list
  keeps everything you removed, each with **Put Back** (`library.restore`; `library.list` returns `removed`). A
  removed visual can come back now.

**Checked (third pass).**
- **Engine tests:** 22 in `library.test.ts`. They add the review's cases: Locate… then re-reading and a restart;
  two HTMLs of the same size; `.cache/metadata.json`; `noteRequest` returning no request for an agent with its
  utility off; Put Back and the removed list; a saved visual linked, a later handover of its file, and the file
  deleted.
- **In a copy of the app:** two-line rows with notes, a CSV's rows and a Markdown heading in tiles and the
  preview, and Add File….

**Still not checked by hand:** dragging pins, Add/Show in Library from each place, Save… from a card, a visual's
buttons from the Library, Undo and Put Back, refreshing after a move in Finder, dark mode. That's the review's
proposed task: find last week's rate comparison and open the exact conversation that made it.

**Fourth pass (2026-11-22): where an item lives.** The row's place column showed the conversation's title, often
the start of a prompt ("Mañana tengo e…"). It now says only where the item lives, in the sidebar's words and
icons: a folder and the project's name, the agent's tile and name, "Conversation" for a chat without a project, or
"Added by you". A click shows only that place (the same as the place menu). The exact conversation is in the
tooltip ("Made in “…”"), the preview's Made in, and Open the Conversation. The user chose this from three options;
the others were the place on the note line, and grouping by place, which stays a possible later Day / Place switch.
As the window narrows, the name keeps about 260 pt: the place gives way first (to its icon alone below 80 pt,
with the place in the tooltip), then the "in a conversation" badge. The time keeps 52 pt, and the hover actions
float over the end of the row instead of holding a column of their own. The search field shrinks too.

**Fifth pass (2026-12-13, ux-ui audit Wave 3): apps by their title.** An app leads with its own title, from its
manifest ("Tip calculator"), and the note line starts "App · tip-calculator.html". The audit also asked for the
conversation's name in the place column instead of "Conversation" on every chat's row; that went in and came back
out the same day: conversation titles are still the first message's first line ("Mañana tengo una reu…"), the
fourth pass's reason. The user chose to keep those titles as they are (2026-12-13), so chats keep "Conversation".

## 14. L2: decisions after the review (2026-11-22)

A design review of L2–L4 found that the riskiest failure is an app that looks current while showing old or wrong
data. These decisions replace §2's Keep flow and refine §3 for L2. L3 (the conversation panel) and L4 (tools,
scripts, Piopio's numbers, timers) are unchanged and come later.

**Making an app**
- **`make_app`** is a tool in chats and Build sessions. It takes a title, the page's HTML (which draws from
  `piopio.onData`), and the sources: `{ name: { file, columns? } }`.
- **From a visual:** the card's header has **Make app** (it replaces Keep; AL6). It sends "Make the “*title*” visual
  into an app" as your message, and the model calls `make_app`. You can also ask for an app directly.
- **Nothing is written until you allow it.** The approval card names the exact files the app will read and where
  it will be saved. Allowing it is what allows those sources (§3.4). After it, the app is in the Library, kind App.

**Where the data comes from**
- **The model names the files**, and the engine checks that each one exists and can be read: CSV, TSV, JSON,
  Markdown or text, at most 2 MB.
- **Figures that only exist in the conversation** get written to a CSV first. The tool's description says so; the
  engine refuses a source that isn't a file.
- **One base for paths:** the engine writes the manifest itself, with each path relative to the app's own file.
  The model gives paths as it knows them (relative to its folder, or absolute). Absolute paths are kept, so a file in
  a synced Drive or OneDrive folder (`~/Library/CloudStorage/`) works.
- **Chat folders are temporary** (deleting a chat deletes its folder). A source in a chat's own folder is copied
  beside the app, and the app reads the copy. The approval card says so.

**Where an app is saved**
- In a project: `<project>/apps/<name>.html`.
- Elsewhere: `~/Piopio/Apps/<name>/<name>.html`, with any copied data in the same folder.

**When the data is wrong**
- **Checks in the engine, not the page.** A CSV source can list the `columns` it needs. A missing column, an empty
  file, a file that's gone or can't be parsed makes that source fail.
- **A failed source keeps its last good data**, and the page gets `stale: ["expenses"]`.
- **The app page's toolbar says it**, in Piopio's own UI rather than the page's: "expenses.csv has no “amount”
  column · showing 10:42's data".
- **Values:** a CSV row is an object by column. Plain numbers (`12.5`, `-3`) become numbers; anything else stays
  text.

**What the file is**
- **Opened anywhere else,** the file shows "Open in Piopio to see live data". The cache lives in the engine's
  folder, not in the page. A dated snapshot to share is later.
- **Pinning is only for finding it.** L2 has no timer; L4 keeps Pin and Refresh in the background as two settings.

**Protocol (L2)**

| Method / event | Does |
|---|---|
| `apps.open { path }` | The manifest, the page's HTML, each source's data and status, and whether the sources are allowed; watches its files while open |
| `apps.refresh { path }` | Reads every source now |
| `apps.close { path }` | Stops watching |
| `apps.allow { path }` | Allows the sources the manifest lists now |
| `apps.data` (event) | New data and status for an open app, after one of its files changed |

**L2 is done when:**
1. A chart of a CSV becomes an app that redraws when the CSV changes, with no model turn.
2. A row in a new category that crosses the budget changes every figure the app shows (checked by hand on a real
   model's app).
3. An empty file and a renamed column fail with the last good data kept and dated.
4. An app made in a chat still opens from the Library after the chat is deleted.

### L2 as built (2026-11-22)

**Engine**
- `app-manifest.ts`: the manifest (checked, and written by the engine), its sources' kinds and rules, and what each
  Piopio read may ask for. `app-sources.ts`: reading and checking a file source.
- `apps.ts`: the service: reading calendar and Piopio sources, the cache (`apps-cache/`), what's allowed
  (`apps.json`), the page's history for Undo, and watching an open app's page and source folders.
- `tools/apps-tool.ts`: `make_app`, in chats, Build sessions and conversations on a coding agent. It asks through
  each one's approval card, and writes nothing before Allow.
- **The Library** lists the app from the tool's result as kind App: an `.html` with a manifest is an app.
- **The protocol** methods are `apps.*` rather than `app.*`, because `app.tool` is already the engine asking the Mac
  app.

**App**
- **Make app** in a visual card's header, in chats and Build. Agents don't have `make_app`, so their cards don't
  show it.
- **The app opens in a large sheet** wherever a file opens: the Library, a pin, the app's card in the conversation.
  The toolbar has the title, "Updated 10:42" (or "Data from 10:42" when a source failed), Refresh, Sources and
  Show in Finder.
- **Notices above the page**, in ink as the design system's warnings are: a source that failed, with what's shown
  and since when; sources waiting for Allow.
- **`piopio.onData`** is in every visual's bridge. A page opened outside Piopio gets a stand-in that says to open it
  in Piopio.
- `PIOPIO_DEMO_APP=<path>` for captures.

**Different from §14:**
- **A sheet, not a page with a conversation panel.** L3 made it a page (§15).
- **An app's buttons sent nothing.** Since L3 they fill in its conversation's box.

**Checked**
- **Engine tests:** `apps.test.ts` (14) covers tables, making in a project and from a chat, refusals, a new
  category, an empty file, a renamed column, a gone file, the watch, Allow and a restart. An `engine.test.ts` case
  covers a scripted chat that writes a CSV and calls `make_app`: the card's text, nothing written before Allow, the
  Library's App item, and opening the app after the chat was deleted. The whole engine suite passes (323), and so do
  the Swift tests.
- **In a copy of the app, with a chart of a CSV:**
  - **A new row:** "Car, 450 €" in November changed every figure: the total (1.032 → 1.482 €), the categories
    (3 → 4), the months over budget (1 → 2 of 3), the chart and the latest rows.
  - **A renamed column** ("amount" → "importe") showed the notice and kept the last good data.
  - **A scripted chat** showed Make app on its visual and waited on `make_app`'s card.

**Not checked:** a real model making an app from a visual; the app redrawing while open as a file is saved, by
hand (the engine's watch is tested); Allow after a page edit adds a source, by hand; dark mode.

## 15. L3: changing an app by talking about it (2026-11-22)

**What you see**
- **An app opens as a page** wherever it's opened from: the Library, a pin, its card in a conversation, or its
  conversation in the sidebar. The app fills the content card. On the right is a 360 pt panel, **Ask or change**,
  that's open the first time and then stays as you left it (AL11). The toolbar's ◧ shows or hides it.
- **The conversation is made when you first write** in the panel, so opening an app leaves nothing behind. It's a
  chat titled "*App* (app)", listed with your conversations, and it opens the app.
- **Its place:** in a project, the project's folder, so it can read the project's data. Otherwise the app's own
  folder, where a copied source sits too. A chat may only edit files in its place.
- **A button in an app** (`piopio.send` or `piopio.prefill`) puts its words in the panel's box, for you to send.

**A question isn't a change** (the review's point 5). Each turn, the conversation is told:
- which page the app is, and what it reads;
- that a question gets an answer, and the app doesn't change;
- that a change you ask for is an edit to the page, keeping its sources unless you ask for new ones;
- that when it's unsure which you meant, it answers and offers the change in one line;
- that a change to how the app looks doesn't need the data, so it doesn't read the data for it.

Data reaches a model only when the answer needs it, as an ordinary file read that says which file.

**Undo is the page's, not the folder's** (the review's point 6)
- **Each change is a revision of the page.** The engine keeps up to 30, with the page before and after, in
  `apps-history/`. One request that edits the page several times is one revision, labelled with the request's first
  line.
- **Undo** (in the toolbar, with that label in its tooltip) puts back the page before the latest change the
  conversation made. Data files aren't touched, so a purchase added since stays.
- **Changes made outside Piopio** (your editor) are revisions too, but they aren't Undo's. If the page changed
  outside after the change you're undoing, Undo says so and asks before overwriting: "spending.html changed outside
  Piopio after “Green bars”. Undo would lose that change too." with **Undo Anyway** and Cancel.
- **A change that breaks the page:** its script errors show above it, with Undo.
- **A change that adds a source** keeps drawing with the data read before, and asks for Allow (§3.4).

**Protocol:** `apps.conversation { path }` (made the first time) and `apps.undo { path, force? }` (CONFLICT when it
would overwrite an outside change). An app's view also carries `undo` (the label and when) and `conversation`.
A session summary carries `app`.

**Checked**
- **Engine tests:** `apps.test.ts` has 18 tests, 4 of them new:
  - one request's edits make one revision, and Undo keeps the new data;
  - Undo goes back one request at a time;
  - an outside edit blocks Undo until it's forced;
  - what the conversation is told.

  An `engine.test.ts` case covers one conversation per app, its title and app, an edit through the chat's tools in
  the app's folder, the label, and Undo. The whole engine suite passes (328), and so do the Swift tests.
- **In a copy of the app:** opening an app showed the page with the panel. A message in the panel ("Lower the
  budget to 1.000 €", with a scripted edit) changed the page, which reloaded by itself ("Over budget" went from 1 to
  3 of 3), and Undo appeared.

**Not checked:** a real model telling questions from changes; Undo, Undo Anyway and a broken page's notice clicked
by hand; an app in a project with a real project chat; dark mode.

## 16. L4, part 1: your calendar as a source (2026-11-22)

The review split L4 into three: Piopio's numbers (which wait for Overview's ledger, OV0), a connector, and scripts
(which wait for spec 36's runner). This part is the connector, Calendar first: the sign-in works, it only reads, and
it has the hard cases (several accounts, one failing while another answers, time zones, "this week" against "the
next 7 days"). The model in §3.2 had a generic `tool` source; reading a connector's text output wasn't enough for an
app, so calendar sources are their own kind.

**The source**
- **In the manifest:** `"week": { "calendar": "this_week", "accounts": ["google-calendar:…", "outlook:…"] }`.
- **Spans:** `today`, `tomorrow`, `this_week` (Monday to Sunday), `next_7_days` and `this_month`, from local
  midnight in this Mac's time zone.
- **What the page gets:** a list of `{ title, start, end, allDay, location, calendar, account }`, sorted by start.
- **Accounts are named one by one.** `make_app` with no accounts takes every connected calendar whose reading isn't
  Off, and its card lists them: "reading Google Calendar (me@gmail.com) and Outlook (me@work.com) for this week".
  An account connected later isn't read: naming it changes the sources, which waits for Allow.
- **No model:** the engine reads the connectors directly (`ConnectorHub.calendars`), not through the model's
  `calendar_events` tool and its text.

**When it goes wrong**
- **Each account is read on its own,** with 10 s each. One that fails keeps its last good events, dated. The source
  is stale, and Piopio's notice names the account: "Google Calendar (me@gmail.com): The server said 503. Its other
  events are from 10:42", with Try Again.
- **Settings › Connectors is checked on every read.** An app reads only what runs on its own. With reading Off or
  "Asks first", that account isn't read, keeps nothing, and the notice says why.
- **A disconnected account takes its events with it** at once, not at the next read. Reconnecting it doesn't bring
  the old events back before a new read. Open apps redraw when connectors change.
- **Stop Reading Its Sources** (in the Sources menu) withdraws the Allow and forgets what the app read from
  calendars. It reads nothing until you allow it again. The Allow notice names the accounts.

**Refresh:** an app reads its calendars when you open it (if the last read is over a minute old, behind the cached
events) and with Refresh. Each read costs no model tokens.

**Protocol:** `apps.revoke { path }`. A source's status has `kind` (file · calendar), and a calendar source has
`accounts` (each with its label, state ok · failed · gone, error, and when it was read and when it failed).

**Not in this part (next):**
- **Refreshing on a timer** as an automation with no model ($0), shown in Automations and kept apart from Pin (the
  review's point).
- **The same contract for mail.**
- **Piopio's numbers and scripts.**

**Checked**
- **Engine tests:** `apps.test.ts` has 8 new tests:
  - the card's wording and the accounts filled in;
  - events in order from both accounts, read over one Monday-to-Monday span;
  - one account failing, with its last events kept and dated;
  - a disconnected account dropping its events;
  - reading Off and "Asks first";
  - a new account not read until it's named and allowed;
  - Stop Reading;
  - refusals (no calendar, an unknown account, an unknown span), and the spans themselves.

  An `engine.test.ts` case goes through the real connector code against the fake Google and Outlook servers:
  making the app, both accounts' events with no model, `apps.open`, then disconnecting Google, after which only
  Outlook's event remains and Google's account reads as gone.
- **Swift:** an app with a calendar source decodes, with its accounts.

**Not checked:** with your real Google Calendar in the app; the notices and the Sources menu on screen; dark mode.

## 17. Making an app in the conversation: its card, then the app (2026-11-23)

Trying L4 with a real model showed two problems. The app it made didn't appear in the chat at all: `make_app`
folded into "Thought for 24s, 1 step", and you had to find it in the Library. And the question was one long
sentence, with nothing to show for it afterwards but a grey line. Of three designs, the user chose A for the
question and C for the result.

**A · The question as a card**
- **New app: *Spending*** with three lines: **Reads** (each file, or each calendar account and span), **Refreshes**
  ("When its files change · no model", or "When you open it, and with Refresh · no model" for a calendar) and
  **Saved in** (the app's folder).
- **Not now** and **Make app** (whose tooltip is "Nothing is written or read before this").
- The engine sends these parts with the approval (`args.card`), and the app draws them. No "Make app running" line
  sits above it while it waits.
- **Not made:** one line, "Not made · *Spending*". **Made:** the card leaves nothing, because the app follows.

**C · The app, live, in the conversation**
- **The app the call made appears as a card,** the way a visual does: its page drawn with its data. The header has
  the title, "App · Updated 0:22" (or "Data from …" when a source failed), **Pin** (in the Library) and **Open** (its
  page, with its conversation beside it).
- **It follows its data:** the app's page and data come from the engine (`AppCardSource`). While Piopio runs, an app
  shown in a card stays watched, and its card redraws when its files change or its calendars are read again.
- **`make_app` keeps its own item when steps fold,** as files handed over and visuals do.

**In Build sessions** the question still goes through Build's own approval prompt, with the sentence. Only chats
draw card A.

**Checked:** in a copy of the app with the scripted model:
- card A while it waits, with no line above it;
- after Make app (`PIOPIO_DEMO_ALLOW`), card C with the app drawn from its CSV ("9 expenses · 3287 € in total"),
  "App · Updated 0:22", Pin and Open.

**Not checked:** Pin and Open clicked by hand; a calendar app's card; dark mode.

## 18. L4, part 2: Piopio's own numbers as a source (2026-11-24)

The `piopio` source of §3.2, now that 34's ledger exists (34 OV0–OV4). AL12 holds: Overview stays native; its
numbers are what apps read.

```json
"spend": { "piopio": "stats.spend", "args": { "range": "month", "groupBy": "what" } }
```

- **What it reads:** `stats.spend` (args `range`, `groupBy`, `filter { agent, automation, place }`), `stats.activity`
  (`range`), `stats.budgets`, `automations.runs` (`limit` 1–100, `automation`), `agents` (each with where it runs,
  its model, paused, this month's spend and budget, next run, what waits in its Inbox). The same reads Overview
  makes, in the engine, with no model ([app-manifest.ts](../../packages/engine/src/app-manifest.ts) `checkPiopio`, the server's
  `piopioRead`). Anything else in `args` is refused with what's wrong; `range` defaults to the month.
- **The same as a calendar source:** read when the app opens (if the last read is over a minute old) and on
  Refresh; a failed read keeps the last good numbers, dated, with Try Again; it's part of what Allow covers, so
  another range or grouping waits for Allow; at most 2 MB.
- **The card and the menu** say it in words: "what Piopio spent this month, by what", "Piopio's budgets", "your
  automations' latest runs". The sources menu lists it without a Finder link.
- **The model** learns it in `make_app`'s description, with each read's shape (dollars are an estimate, requests
  without a price are a count, plan rows are tokens), and an app's conversation is told the same about its
  sources.
- **Checked:** in [apps.test.ts](../../packages/engine/test/apps.test.ts) (the card, the read, a failed read, a
  changed range waiting for Allow, every refused argument) and against an engine with a seeded month: an app with
  `stats.spend` and `stats.budgets` was allowed and read both ($39.74, 342 requests). **Not seen drawn:** the
  capture tool can't picture a web view (it draws the window, and WebKit's layer isn't in it), so the page drawing
  in the app wasn't seen; data reaches the page the same way it does for file and calendar sources.
- **Not yet:** the `tool` and `script` sources (the script runner waits for 36's W1), `every` as a model-free
  automation, and "Make an app of this…". *(Since §20, 2026-11-30: all three built; scripts run in pi's codemode
  sandbox, not 36's runner.)*

## 20. L4, part 3: connected apps' tools, scripts, and refreshing on a timer (2026-11-30)

The rest of L4. Spec 36's runner, which §18 waited for, is out of the launch, so scripts run in pi's own codemode
sandbox, the one pi gives the model's code mode (§11's "Codemode's sandbox as a script runner outside a session":
checked, it runs from the engine and from the app's bundle).

**A `tool` source**
- `"inbox": { "tool": "mail_search", "args": { "query": "invoice" } }`: one of a connected app's tools (calendar, mail,
  an app's own MCP tools), with fixed arguments, read with no model ([app-scripts.ts](../../packages/engine/src/app-scripts.ts)).
- **Read tools only, checked every read:** the tool must say it reads for those arguments (12's `access`), and Settings
  › Connectors must let it run on its own. One set to ask first or off fails the source and says where to change it:
  nobody is there to answer a question (as calendars, §16). A tool that sends or changes is refused when the app is
  made. A turned-off MCP read now comes back as an error, not as text the page would draw.
- **The page gets** `{ text, json? }`: the answer as text, and parsed when it's JSON.
- **Allow covers** the tool and its arguments: other arguments wait for Allow.

**A `script` source**
- `make_app` takes `{ "code": "…", "tools": ["mail_search"] }`; the engine saves the code beside the app as
  `<app>.<source>.js`, and the manifest names it: `"bills": { "script": "spending.bills.js", "tools": ["mail_search"] }`.
- **It runs in the sandbox** with only the tools it lists, each a read tool checked again per call with its
  arguments: no `fetch`, no files, no timers. At most 20 calls and 30 s; what it returns is the data. A tool's
  answer reaches the script as its JSON, or its text.
- **The script's own text is part of what Allow covers:** a changed script waits for Allow, as a new source does,
  and the app shows what was read before meanwhile.
- **The engine's bundle:** the sandbox uses `codemode-worker.js` next to `main.js` when it's there.

**Refreshing on a timer (`every`)**
- **Sources › Refresh in the Background:** Off (when you open it), every 15 or 30 minutes, every hour, 3 or 6 hours,
  or once a day at 8:00. Kept apart from Pin (§14).
- **It's an automation with no model:** "Refresh *Spending*", run by "No model", listed in Automations with its runs.
  A run reads the sources (files too) and costs $0, so Piopio's monthly budget never holds it; an open app redraws.
  A run whose sources wait for Allow, or fail, is a failed run that says which. Off removes the automation.
  (`apps.schedule { path, every }`, an app's view has `every`; the automation has `runsAs: "app"` and `app`.)
- **Not yet:** the blue dot on the app's row after three failed runs in a row (§3.5).

**Make an app of this…** on Overview › Spend (not when it's filtered to an agent): a new chat with the request
already in its box, "Make me an app of what Piopio spent this month, by what it was for…", for you to change or
send. The model makes it with a `piopio` source (§18), so it reads the same numbers with no model.

**Checked**
- **Engine:** `apps.test.ts` (4 new): a tool source's read, its JSON, a failed read and one that asks first, new
  arguments waiting for Allow; refusals (a tool that sends, one no app offers, a script with none); a script's file,
  its result, new data, a changed script waiting for Allow and unable to reach a tool it didn't list; a script's
  network, a 25-call loop and no return. `automations.test.ts`: an app's refresh listed as "Refresh Spending · Every
  hour · No model", run at $0 reading a new row, changed to every 15 minutes, and removed.
- **The bundle:** a script source run from a bundled build, as the app ships it.
- **Not checked:** a real connected app's tool as a source; the menu and notices on screen; dark mode.

## 19. Installing an app on the Mac (proposed, 2026-11-25)

Status: proposed, not built. The user asked for it on 2026-11-25. **Parked 2026-11-30** (the user): out of the
launch's scope, kept here for after it. The decisions below still need confirming (AL13–AL18).

An app you use every day, like *Spending* or *This week*, should open the way a Mac app does: from the Dock,
Spotlight, Launchpad or ⌘Tab, in a window of its own, without opening Piopio's main window and finding it in the
Library first. This is what Safari's **Add to Dock** and Chrome's installed web apps do for websites. A Piopio app
can't use either of them, because its data comes from the engine (§3) and the page can't reach the network (25 VS5).
So Piopio makes the small Mac app itself.

### 19.1 What you see

1. **Install on Mac…** is in the app page's toolbar menu (next to Show in Finder), in the app card's header menu (§17
   C) and in an app's ⋯ menu in the Library. Only apps have it. Other Library items don't.
2. A sheet shows:
   - **Name**: the app's title, which you can edit.
   - **Icon**: made from the app's picture (the Library's thumbnail, inside the Mac's rounded square), or a glyph
     and a colour from the design system's palette. You can choose either.
   - **Where**: `~/Applications/Piopio Apps/`, the same folder style Chrome uses for its apps.
   - The line "Opens in its own window. It reads its data through Piopio, which starts in the background if it isn't
     running."
   - **Cancel** and **Install**.
3. After Install, Piopio says "*Spending* is in Applications · Show in Finder · Keep in Dock". **Keep in Dock** adds
   it to the Dock. Spotlight and Launchpad find it on their own.
4. **Opening it** shows a window titled *Spending*, with its own Dock icon and its own ⌘Tab entry. The window has
   the app at full width under a slim toolbar: "Updated 10:42" (or "Data from 10:42" when a source failed),
   **Refresh**, and **Ask or change**, which opens the app's page in Piopio with its panel (§15). The window
   remembers its size and position.
5. **Notices** are the same as on the app page: a failed source with Try Again, and sources waiting for Allow. You
   can allow them in the window, because the card says exactly what is read, as it does in Piopio.
6. **A button in the app** (`piopio.prefill`, `piopio.send`) opens the app's page in Piopio with the words in
   the **Ask or change** box, for you to send. The installed window has no composer of its own.

### 19.2 What gets installed

- **A small app bundle**, `~/Applications/Piopio Apps/Spending.app`. Its program is the same for every installed
  app. Piopio ships it inside itself (`Piopio.app/Contents/Helpers/Piopio App.app`) and copies it on Install. Only
  the name, the icon and two keys in its `Info.plist` change:
  - `PiopioAppKey`: the app's Library key (§13), so the installed app survives a move or Locate… (§13's aliases).
  - `PiopioAppPath`: the app's path when it was installed, used if the Library doesn't know the key.
- **Its bundle ID** is `app.piopio.installed.<hash of the key>`, so the Dock, ⌘Tab and window positions tell two
  installed apps apart.
- **Signing:** Piopio signs the copy for this Mac (ad hoc) after writing its `Info.plist` and icon. A bundle made
  on this Mac has no quarantine mark, so Gatekeeper doesn't stop it. This is how Chrome's app shims work. It still
  needs checking with a notarized Piopio (§11).
- **It stays a file:** you can move it, put it in the Dock, or drag it to the Trash like any other app.

### 19.3 How it works

- **It's a client of the engine,** like Piopio's main window. It connects to the engine's socket
  (`engine.sock`, 02 §2) and uses the methods an app page already uses: `apps.open`, `apps.refresh`,
  `apps.allow`, `apps.close` and the `apps.data` event. The engine already accepts more than one connection.
  The engine still reads every source, so nothing about what an app can read changes.
- **When the engine isn't running:** with background mode on (02, the LaunchAgent) it's always there. Otherwise the
  installed app starts Piopio hidden (`open -g -j`), waits up to 10 s for the socket, and meanwhile shows the cached
  data the engine left in `apps-cache/`. If the engine still doesn't answer, the window says "Piopio didn't start"
  with **Open Piopio**.
- **The web view is the same:** the same wrapper, tokens, CSP, `piopio.onData` and offline rule as a visual (25 §4,
  §5). It's moved into a Swift module that Piopio and the installed app both use (`AppWebView`), so the two can't
  draw an app differently.
- **What it may ask the engine:** only the `apps.*` methods above, plus `library.list` for its own key. It says
  `hello { client: "installed-app", key }` when it connects, and the engine refuses anything else from that
  connection. The socket was already open to every process of this user (mode 0600), so this adds no new door, but it
  keeps the installed app from doing more than drawing its app.
- **Updates:** when Piopio starts after an update, it replaces the program in each installed app it knows about,
  keeping the name, icon and keys, and signs it again. An installed app that's open at the time is updated the next
  time it opens.

### 19.4 Keeping it in step

- **Piopio knows what's installed.** The Library item records the bundle's path (`installed` in `library.json`). The
  preview says "Installed on this Mac" with **Show in Finder** and **Remove from Mac**. Piopio checks that the bundle
  is still there when it lists, as it does for files.
- **Renaming the app** (its title) doesn't rename the installed app. The preview offers **Rename on Mac too**.
- **Removing from the Library** an app that's installed asks: "*Spending* is also installed on this Mac." with
  **Remove from Mac too**, **Keep It Installed** and Cancel.
- **Move to Trash** of the app's file also moves the installed app to the Trash, after the same confirmation.
- **When the file is gone:** opening the installed app says "*Spending*'s file is missing" with **Locate…** (the
  same as the Library's, §13) and **Remove from Mac**.
- **Dragging the installed app to the Trash** yourself is fine: the Library notices it the next time it lists and
  drops "Installed on this Mac".

### 19.5 Not in this part

- **A Dock badge** for a failed source, or for anything else. The window's notice says it when you open it.
- **Open at Login** for an installed app. You can add it in System Settings › General › Login Items.
- **Installing other Library items** (documents, pages, visuals). Only apps have live data. A page can be opened from
  the Library.
- **Installing on another Mac** or sharing the installed app. The bundle only works with this Mac's Piopio and this
  Mac's copy of the file (§9, sharing an app).
- **The phone:** L5 draws apps on the phone. Putting one on the phone's home screen belongs there.
- **Its own composer.** Changing an app stays in Piopio, where its conversation and Undo live (§15).

### 19.6 Phase

| # | Delivers | Done when |
|---|---|---|
| **L6 · Installed apps** | Install on Mac… with name and icon; the helper app, copied and signed; its window with toolbar, notices and Allow; starting Piopio in the background; Remove from Mac and the Library's link to it; updating installed apps when Piopio updates | *Spending*, installed and kept in the Dock, opens in its own window from the Dock and Spotlight with Piopio quit, redraws when `expenses.csv` changes, and opens its page in Piopio from **Ask or change** |

L6 needs only L2: an app on files is enough to install. It doesn't wait for L4's timers.

### 19.7 Not verified

- That an ad hoc–signed copy of a helper shipped in a notarized Piopio opens without a Gatekeeper prompt on a
  current macOS, and still does after Piopio updates it.
- That WebKit in a second, small process costs little enough to keep three or four installed apps open all day.
- That Spotlight and Launchpad index `~/Applications/Piopio Apps/` straight away.
- That `open -g -j` starts the engine fast enough that the cached data is only on screen for a moment.
