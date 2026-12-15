# Activity log

Proposal and build (2026-11-05): `activity.html` is the clickable mockup (now vs proposed; done, opened, working, a
failed command).

What a turn did before answering (thinking, reads, commands, edits) is one quiet line that opens into a short log.

- **The line** is one run of text in the order things happened: "Thought for 4s, ran a command, read README.md".
  File names are a shade darker, with no box (the box broke the sentence and left a gap before the comma). Edits keep
  their green +N. A failed command reads "ran 2 commands (1 failed)".
- **Opened**, a log on a thin rail: a glyph per step (thought, read, ran, wrote, searched…), the verb and its object in
  mono, and on the right how it ended (+N, exit code in red, duration; steps under 0.1 s show none). A failed step's
  glyph is a red ✕. Open (files) and Copy (commands) show while pointing at the row, in grey.
- **Thinking** is the first step: "Thought for 4s", then two lines of it in small grey, with Show all / Show less (it
  scrolls past 360 pt). No second disclosure, no thick rule.
- **A thought lives in the line from its first word** (2026-12-15): while the model thinks the line says
  "Thinking…" with a spinner, and opened, its thought step grows as it streams. When the answer starts its text or
  calls a tool, the same line says "Thought for 4s, …": nothing shows on its own and then moves. The final answer's
  thought is in the line above it too, and a turn with no tools gets a line with only its thought. An answer with
  an error keeps its thought on its own card. What you opened stays open as the line updates, its steps included.
  Thinking time is kept with a Build session (a `piopio.thought` entry), so reloaded history says "Thought for 4s".
  Code: `groupSteps` and `StepsView` (runtime: `thinkingLive`, `thoughtInLine`), `TranscriptDocument.feedLine`.
- **Commands and scripts** show a short activity label instead of executable code. Bash accepts an optional
  `description`; codemode uses a leading `// Task:` comment, after any `// @options:` line. Labels use the user's
  language; old calls without one show "Running a command/script" or "Ran a command/script". Opened: the exact
  command or script, then its output. Commands retain Copy; a `cd` outside the project shows "in <folder>" on the
  right. Approval rows still identify the actual command.
- **One command alone** (no thought, no other step): the line already names it ("Running the tests…"), so it opens
  straight to `$ <command>` and its output, with no log row repeating the line (2026-11-20).
- **External tools** show readable operation and server names. The original tool name, arguments and output are
  available when opened.

Code: `ItemRenderer.activityParts` (order), `displayCommand`, `toolCard` (glyph, Copy, full command),
`DisclosureCardView.line` and `LogStepView` in `Cards.swift`.

Checked with captures of a scripted Build session (the faux model gained `think:` lines): closed, opened, and with a
failing command. Not checked by hand: hovering a row to see Open/Copy, and Show all on a long thought.
