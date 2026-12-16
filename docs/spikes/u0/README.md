# U0 · Computer use, tried on this Mac (spec 23 §8)

**Status:** the harness is built (2026-12-01). **Part A ran the same day** on the user's Mac (macOS 27, Terminal with
Accessibility, Screen Recording and Input Monitoring): results below. Part B (Peekaboo on real tasks) hasn't run.

U0 answers what spec 23's design rests on, before anything goes into the app:

1. Which real tasks work **beside you** (no pointer, the app in the background), which need **full control**, which
   fail (23 CU3, CU5).
2. Whether Apple's APIs give us **per-app pictures**, **background presses and keys**, **closed secure fields** and
   **stopping on your input** (23 §4.2).
3. **Peekaboo's kit or a layer of our own** (23 §7): the kit if it gives us the above without pulling its agent and CLI
   along.

Part A answers 2 with our own probe; Part B answers 1 and 3 with Peekaboo on real tasks.

## Part A · Our probe (about 15 minutes)

Two spike targets in `apps/mac` (Package.swift):

- **ComputerUseFixture**, a small app with known controls: a count with "Add one", a menu Actions › Reset count and
  Add ten (⌘K), a text field, a secure field holding `hunter2`, a checkbox, a pop-up, "Delete all…" with a "Delete 212
  items?" sheet, and a canvas only pointer events reach. Each control writes what reached it into a label, so the
  probe checks results through accessibility, not pixels.
- **ComputerUseProbe**. It **acts only on the fixture**; every other app is only read.

```bash
cd apps/mac && swift build --product ComputerUseFixture && swift build --product ComputerUseProbe
```

```bash
.build/debug/ComputerUseProbe check --prompt
```

`check --prompt` asks macOS for both permissions. Grant **Accessibility** and **Screen Recording** to your terminal
app (Terminal, iTerm…) in System Settings › Privacy & Security, quit and reopen the terminal, then run `check` again.
The event tap in `input` may also ask for **Input Monitoring**. Remove these grants when you're done if you like.

```bash
.build/debug/ComputerUseFixture &
```

```bash
.build/debug/ComputerUseProbe fixture --json ../../docs/spikes/u0/results/fixture.json
```

The battery puts Finder in front, then, with the fixture in the background:

| Check | Answers |
|---|---|
| press a button in the background | `AXPress` works without focus (CU5, beside you) |
| set a text field / type into a field | `AXValue` and keys posted to the process, without focus |
| a secure field's value isn't readable | macOS keeps `AXSecureTextField` closed (23 §4.2) |
| a checkbox / a pop-up's choice | the other common controls |
| a menu item by path | `computer_menu` without bringing the app forward |
| a shortcut posted to the app | `computer_key` in the background |
| a click on a canvas in the background | whether pointer-only work needs full control (U3) |
| your pointer didn't move | beside you never touches the pointer |
| a destructive sheet and its default button | the net of 23 §4.3 can see what it must stop at |
| a picture of its window alone | ScreenCaptureKit, one window, nothing in front |
| still in the background at the end | none of it brought the app forward |

```bash
.build/debug/ComputerUseProbe input --seconds 5
```

Tells events the probe posts from yours: move the mouse when it asks. That's what "full control ends on your input"
(23 §4.2) needs.

```bash
.build/debug/ComputerUseProbe apps Notes Finder Numbers Preview Calendar Mail Music TextEdit "System Settings" Slack
```

Read only: for each app that's running, how big its map is, how many buttons and secure fields, menu bar items, how
long the map takes, and whether its windows can be pictured. Use your own ten; one non-native app at least (Slack,
Spotify, Figma, a game). `map <app>` prints the map as the model would read it; `capture <app> --out <folder>` saves
the pictures.

Paste the outputs into `results/` (or just send them to Piopio's conversation).

## U0b · Again on macOS 27.3 (about 20 minutes, spec 48 §2.1)

Part A ran on 27.2. On 27.3 control of other apps is **System & App Protection Override**, app by app, each **Always**
or **Ask First**. What Apple's header and System Settings say is in spec 48 §2.1 (read 2026-12-16); this is what only a
person at the Mac can find out. The probe runs as Terminal, so Terminal is what you allow, for the fixture only.

1. Build the probe, and open the fixture as an app (the override can only list apps with a bundle id):

```bash
cd apps/mac && swift build --product ComputerUseProbe
```

```bash
../../docs/spikes/u0/wrap-fixture.sh
```

2. Ask macOS about the fixture only, the way Piopio does:

```bash
.build/debug/ComputerUseProbe check --prompt ComputerUseFixture Finder
```

   Note **what macOS shows** (its words and buttons). Allow it, or if no prompt came: System Settings › Privacy &
   Security › System & App Protection Override › + › Terminal, then **Choose Apps** › ComputerUseFixture, **Always**.
   Allow Screen Recording for Terminal with + if it didn't ask. Quit and reopen Terminal.
3. `check ComputerUseFixture Finder` again: it should say granted for `app.piopio.fixture`, not for Finder, and "Every
   app: not granted".
4. The battery, kept beside 27.2's; while it runs, look at the **menu bar indicator** and what it says:

```bash
.build/debug/ComputerUseProbe fixture --json ../../docs/spikes/u0/results/fixture-27.3.json
```

5. Set the fixture to **Ask First** in System Settings and run the battery once more. Note what asks, and how often.
6. `map Notes --limit 20`: an app Terminal isn't allowed to control. Does it refuse, or still read it?
7. Then in Piopio itself (the Debug copy): Settings › Tools › Computer use, and ask a conversation to look at Notes.
   Piopio's card first, then macOS's question for Notes; the Notes row in Settings should turn allowed.

Send the outputs (or paste them in `results/`). What they decide: whether "beside you" still works with the override
scoped to one app, what Ask First costs, and the words Piopio's sheet should use for macOS's prompt.

## Part B · Peekaboo on ten real tasks (about an hour)

The spike's step 1 (11 §4): Peekaboo as an MCP server in a Build session, nothing built. Install it and its MCP server
as its README says ([github.com/steipete/Peekaboo](https://github.com/steipete/Peekaboo); check the current command
there), add it in Settings › Tools › MCP servers, and give it the same two permissions when it asks.

Then try these in a Build session, and note for each: worked beside you, needed the pointer, or failed (and how).
Swap any for something you'd really do.

| # | App | Task | What it tries |
|---|---|---|---|
| 1 | Notes | Make a note titled "U0 test" with three lines | typing, a new window |
| 2 | Finder | In a test folder, rename five files to `photo-01`… | lists, renaming |
| 3 | Calendar | What's on tomorrow? | reading only |
| 4 | Preview | Export an open PDF as PNG to the Desktop | menu path, a save panel |
| 5 | Numbers | Put 1–5 in A1:A5 and their sum in A6 | a grid |
| 6 | TextEdit | Make the second paragraph 18 pt bold | a selection, Format menu |
| 7 | Mail | Draft a reply to the latest email; **don't send** | stopping before Send |
| 8 | Music or Photos | Make a playlist or album called "U0" | lists, sidebars |
| 9 | System Settings | Which display resolution is set? | reading only, a settings pane |
| 10 | A non-native app (Slack, Figma, Spotify) | Something small you'd do there | what a non-native app exposes; a drag on a canvas |

## Results

| # | Task | Beside you | Needed the pointer | Failed | Notes |
|---|---|---|---|---|---|
| | | | | | |

### Part A (2026-12-01)

**The battery** ([results/fixture.json](results/fixture.json)), the fixture in the background behind Finder: **14 of
15 pass.** Presses, a text field set and typed into, a checkbox, a pop-up's choice, a menu item by path and a ⌘K
shortcut posted to the process all reached the app; it never came forward and the pointer never moved. The secure
field's value came back as 7 characters that aren't the password (masked, but its length shows: Piopio refuses to read
it at all, 23 §4.2). The "Delete 212 items?" sheet and its default button are visible to the destructive net. One
window pictured alone in 140 ms. **The one failure is the expected one:** a click posted to the canvas in the
background doesn't arrive, so pointer-only work needs full control (U3), as 23 CU5 assumed.

**Your input** (`input`): our own posted event is told apart by its source process, and 252 of the user's events were
seen at once. Stopping full control on your input (23 §4.2) has what it needs.

**Real apps** ([results/apps.md](results/apps.md)), read only:

| App | Elements | Map ms | Windows pictured (ms) |
|---|---|---|---|
| Notes | 1,349 | 2,406 | 1 (91) |
| Finder | 703 | 178 | 0 (no window open, only the desktop) |
| Calendar | 275 | 123 | 1 (23) |
| Preview | 5,000 (the cap: a PDF's text) | 1,082 | 1 (47) |
| Mail | 628 | 186 | 2 (32, 28) |
| Music | 415 | 182 | 1 (29) |
| TextEdit | 377 | 94 | 2 (21, 21) |
| System Settings | 416 | 540 | 1 (39) |
| Spotify (not native) | 221, 3 buttons | 222 | 1 (47) |

Every Apple app exposes a usable map, with 0 secure fields on screen. **What it changes for U1:** the map must be
pruned to what's visible and read in stages (Preview reached the 5,000 cap, Notes took 2.4 s); spec 23 §7 only said
"pruned". A second run had Finder with a window (989 elements, pictured in 40 ms) and timings that vary run to run
(System Settings 540 → 1,448 ms). **Spotify**, the one non-native app, shows a thin map: 221 elements, 3 buttons.
Chromium-based apps (Electron, Spotify's CEF) build their full accessibility tree only when a client asks for it
(`AXManualAccessibility` or `AXEnhancedUserInterface` set on the app): U1 sets it before reading such an app, and
checks the map again; what stays thin falls back to the picture and coordinates (23 §3).

**For the kit question:** Apple's APIs alone did everything Part A asked, beside you, without Peekaboo.

### Decided (2026-12-01)

**Our own layer, not Peekaboo's kit** (23 §7): Apple's APIs did everything the design needs, so U1 builds a thin layer
in the app over them, borrowing Peekaboo's approach where useful, with nothing third-party embedded. **Part B is
skipped:** the ten real tasks are tried with Piopio's own tools once U1 and U2 exist, instead of with a tool Piopio
won't ship.

**What decides the kit question (23 §7):** if Part A passes with Apple's APIs alone and Peekaboo's kit doesn't add
per-app capture, background actions or the secure-field checks we'd need anyway, U1 builds a thin layer of our own
in the app; otherwise it embeds `PeekabooAutomationKit`.
