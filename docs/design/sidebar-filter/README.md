# The filter on the line (2026-12-30)

**Round 2, the same day** (the canvas's "Filter, round 2" page, spec 18 §29): the icon is centred on the line and, with
filters on, turns dark with how many (no words); the list ends with "N hidden by filters · Clear"; the menu starts with
Clear Filters and has no summary; Status (Everything, Needs You, Working Now) and Updated (3 days, a week, any time)
replace Earlier Conversations, Every Row and Fold Side Conversations, so the "N side" chip is gone; Filter by Name keeps
the filters, with their mark at the field's start. The first round, below, is kept for its reasons.

The sidebar stays one list (docs/spec/18 §24). What it shows is chosen with a filter that sits on the hairline under the
pages and takes no height. The canvas, with the directions not chosen (a section rail, pages and Recent, tabs, your own
sections, Orca's filtered list, a filter row, a filter per header), is
[here](https://claude.ai/artifact/9g1KkPFgvGaZUdHrcgVDsD). The chosen one is its "On the line" page.

- **The icon.** At the right of the line, on the sidebar's own grey so it cuts the line. With the usual sidebar it's the
  icon alone; once something differs it says what in a few words ("No agents · Every row", two at most, then "+N").
- **Its menu.** Filter by Name (⌥⌘F); Show: Agents, Projects, Conversations; Lists: Earlier Conversations, Every Row,
  Fold Side Conversations; Show Everything; Back to the Usual Sidebar. The defaults are the sidebar as it was.
- **Filter by Name.** ⌥⌘F (⌘F stays the text views' Find) opens the line into a 24pt field in the same place, so
  nothing under it moves. Every list shows only what matches by name, folded, earlier and capped rows included; lists
  with no match leave. The field shows the count, ⋯ opens the menu, esc or ✕ closes it.
- **Side conversations folded.** A "2 side" capsule before the row's dot; a click unfolds them, the rest of the row
  still opens the conversation.

Not built: hiding conversations started by automations (a session doesn't say it was), and two-line rows (the "Improved
list" page): the rows stay one line.

## In the code

- `apps/mac/Sources/PiopioKit/SidebarFilter.swift`: what the filter shows, its words and how it's kept (`SidebarFilterTests`).
- `apps/mac/App/Piopio/SidebarFilterLine.swift`: the icon, its menu and the field.
- `apps/mac/App/Piopio/MainSidebar.swift`: each list with the filters and the query applied, and "N hidden by filters".
