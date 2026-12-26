# Inspector, Files and toolbar: as built (2026-11-09)

The handoff is in [README.md](README.md); the canvas is `Harness Panel Proposals.dc.html` (approved: 5a, 2a, 4a, 3a).

## Where it lives

- **Toolbar** (`BuildViews.swift`, `SessionPanel`):
  - The icons are Summary (`list.bullet.rectangle`, ⌘I) and Files (`folder`, ⌘P), then Terminal, a divider, and `…`.
    On 2026-11-15 the Inspector took the chat's name and icon, Summary: `sidebar.right` read as "open the side
    panel", which Files and the Browser do too.
  - A blue dot sits on Inspector while the session waits on you.
  - "Open in <editor>" moved into `…` in an earlier change.
- **Inspector** (`Inspector.swift`):
  - **One column (2026-11-15; it had Session and Changes tabs):** Setup (Project · branch with the git menu, Runs
    on, and Tools, which unfolds into the old Uses and Skills switches), Read, Changes, and the plan's three states.
    Since 2026-11-18 the plan is a timeline ([plan-timeline](../plan-timeline/README.md)), not a bar and a checklist.
  - Whether Changes is open is remembered per session (`inspectorChangesOpen` in defaults); it starts closed.
    `PIOPIO_DEMO_INSPECTOR_CHANGES=1` opens it for captures.
  - **Shared footer:** `InspectorFooter`.
- **Changes** (`InspectorChanges.swift`, `ChangesBlock`):
  - Closed, a row like Read: "38 files · 9 commits ›" ("Nothing yet" when there's nothing). The › turns down when
    it's open.
  - Open: +/−, how many are new and Review all (when the session changed files), then the timeline: Not saved yet,
    then the commits since the session started, newest first and open. Three are shown before "N earlier commits".
  - A file opens the diff review.
  - Right-click a file in Not saved yet to revert it.
- **Files** (`FilesPanel.swift`):
  - At the top: the filter (the same file search as @), and All or Touched.
  - The tree marks files N (new), M (changed) or R (read), and folders with a dot when something inside was touched.
  - **Touched** is what this agent did with its own tools: the files it read and the ones it wrote or edited. It isn't
    everything that changed in the folder since the session started, which in a long session also counts your
    commits, other agents' work and what commands changed. Changes shows all of that.
  - At the bottom, the legend.
  - Clicking a file shows its preview in the panel: Diff or File, Open in editor, Mention in chat.
- **Engine:**
  - `git.log` returns each commit's files with +/− (`--numstat`).
  - `git.status` gives each uncommitted file's +/−; for an untracked file, its number of lines.

## The panel says what needs you, and stays still (2026-12-26)

- **Runs on is a menu** (`RunsOnMenu`), like the branch's: Continue in Your Cloud… (or on Your Server…), Bring Back to
  This Mac, or why the conversation can't move. It was plain text, so the move was only in the … menu and the sidebar's.
- **An app whose sign-in ended** (`ToolChoice.SignedOut`) takes one line, as any other: "Gmail  Signed out  [Sign In]"
  ("1 of 2 signed out" with more accounts), then "Finish in browser…  [Cancel]". The button takes the switch's place
  until it works; a right-click turns the app off here. Rows keep their order, so nothing jumps once it's fixed.
- **Folded, Tools says it** after the yolk dot (docs/design/waiting): "Gmail needs sign-in", or "2 need sign-in" with
  their names in the tooltip. An app with no working account doesn't count as on: "2 of 3 on".
- **This session stays below Read.** With uncommitted files it used to move to the top on a card and open by itself;
  now its line says "3 uncommitted".
- **This session counts the session's own work** (`SessionWork`, PiopioKit). In a shared checkout it counted every
  commit on the branch, up to 50, and every file that differed: "620 files · 50 commits" on a busy main. Now: files it
  edited with its tools, the commits Git reported in its commands (or, from a quiet `git commit`, made while it ran),
  those of nothing but its files, and the files in all of these. A file only a command changed counts once it's committed;
  until then it's in Uncommitted. In a worktree of its own, in the cloud and without git, everything still counts.
- **One line each for skills**, with what they're for in the tooltip, and no headings over a single group (Apps, Files).
- Captures: `PIOPIO_DEMO_TOOLS=0|1|2` makes up three apps, with that many signed out.

## Different from the handoff

- **Terminal stays the drawer under the conversation,** not a right-hand panel. It doesn't close the Inspector or
  Files, so the three buttons aren't mutually exclusive.
- **The old Summary rows the handoff drops are gone:** Now, Made (now Changes), You gave, Follows, and the
  Context group. The old Changes view's list of turns is gone too; Rewind to here stays on each message.
- **The wide file preview beside the conversation is gone.** Path chips, file cards and Read open the Files panel's
  preview instead, as 3a shows.
- **The Read row of a session that has read nothing says "Nothing yet".**
- **No plan:** "Ask for one" appears only after the first answer, while the session is idle. Before that the row says
  "It makes one for longer tasks."
- **The done plan shows a duration only past a minute,** measured from the first checklist update to the last (in
  the header's counter since the timeline, 2026-11-18).
- **Chats keep their own summary column,** but now use the same footer, so context and cost aren't shown twice.
- **Colours use the app's tokens,** so light mode works too. Two were added: `dsWarn` (DS.amber) and `dsRead`.

## Checked

- **App screenshots:** Debug app, scratch data, faux model. They covered:
  - the Session tab with a plan in progress, and with a finished plan;
  - the needs-you dot while a command waited for approval;
  - the Changes tab with Not saved yet and two commits;
  - Files with Touched;
  - a modified file's preview, which opens on Diff.
- **Seen later the same day:** the no-plan state; All with the project's tree; Touched with only N, M and R files.
- **Not seen yet:**
  - "6 earlier commits";
  - a session without git;
  - light mode.
