# Polish · Three small details

Mac app, 2026-12-28. From a UX review of the app that day.

> **Chosen by the user on 2026-12-28, the placeholder included; built.** [Details.html](Details.html), a working
> mockup in light and dark, shows each one today and as proposed.

- **Where it goes.** The start box's pill was only a name, so nothing said it opens a list. Each half that opens a
  picker now starts with what it is, with the picker's own glyphs (`bubble.left` for Piopio, `folder` for a project,
  `bird` for an agent, as everywhere since docs/design/new-and-agents; the branch keeps its own) and ends in a small `chevron.down` in fg2. An agent
  shows its name alone, as a project does.
- **Settings reopens where you left it.** It always opened on Models unless a link asked for a page. It now opens on
  the last page you were on, kept across launches (`settingsPage`); a link still opens its own page, once (the router
  hands its page over and forgets it, so an old link doesn't win over where you went after). With nothing to think
  with yet, Models comes first, as before.
- **Text you read is fg2.** fg3 (`#9B9B96` light, `#77776F` dark) is 2.5–2.7 : 1 on the sidebar and the window in
  light mode, under the 4.5 : 1 text needs; fg2 is 4.9–5.2 : 1 (6.8–7.2 dark). What you read or press moved to fg2:
  section labels (`SectionLabel`), the sidebar's + buttons, "N more ›" and "N earlier conversations", its times,
  branches, "N open" and ⌘K; Home's date, its feed's times and sources, "Tomorrow"; the placeholders of the start box,
  the start pages and the message box; Settings' group names, and the headings and details in the model and target
  pickers. fg3 itself didn't change. It stays for what only decorates (chevrons, ellipses, the idle send button, a
  hover outline, an attachment's ×) and for what's greyed on purpose because it's over (a past timeline row, a quiet
  line, a missing project). Its other uses get the same rule as they're touched.
