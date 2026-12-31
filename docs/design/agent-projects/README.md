# Projects an agent can ask Piopio about

The design for [spec 65](../../spec/65-agents-ask-for-work.md), PA-0 (questions). Of 2026-12-31, proposed, not
approved. Open [Projects.html](Projects.html) in a browser: a working mockup, light and dark, with invented data. Slack
is drawn from memory, only to show where things land.

What the engine does is built: an agent's projects are in its definition (`projects`), its tools ask Piopio there, the
conversations for someone else are confined, and the report wakes the agent where the request came from. What's drawn
here is how you give it projects and say who can ask.

1. **Setup › Projects.** A group of its own after What it can use. **A**: each project with who can ask under it, a
   switch each. **B** (proposed): one line per project, and **Who Can Ask…** opens a sheet with the same switches and
   the month's limit, as the channels it answers in do ([Places.html](../channels/Places.html), B).
2. **Who can ask.** You always, at the project's level. Each contact and each channel the agent answers in, off until you
   turn it on. A channel says that everyone in it reads the answers, guests included.
3. **Details.** One row under Access and memory, **Projects**, which opens Setup on the group.
4. **In Slack and in Piopio.** The thread, Rita's chat with its grey line, and the conversation in Shop's list, marked
   "from Rita".

## Where it goes beyond the spec, or needs it to change

- **Levels aren't shown.** PA-0 has only Questions, so there's no level to choose; Changes adds one (PA1) with PA-1.
- **The month's limit** sits in the sheet (B), not on the row, where it would crowd the line.
- **The Started by bar** saying for whom and that it's confined is PA-2; the app says "Started by Rita · Read only" now.
