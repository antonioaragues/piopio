# Reading type: a conversation's answers

Designed and built 2026-12-30. The user compared a Piopio conversation with one in Claude and found Claude's easier to
read without knowing why. Measured on their captures, Claude's answers were about 12% bigger at the same line spacing.
[options.html](options.html) shows the old type beside a proposal, with sliders for size, leading, column and
paragraph gap, and counts characters per line as it draws.

## What changed

- **Answers and your messages are 15pt** (`DS.answerSize`, was 14), with **1.4 leading** (`DS.answerLineHeight`, was
  1.45). Text size still scales both. Quick Chat keeps 13.5 / 1.45.
- **The column stays 720** (`DS.column`), about 95 characters a line at 15pt, as many as Claude fits in a full window.
  The first capture of Claude had a side panel open, which made its lines look short (about 65 characters), so the
  proposal narrowed the column too. 640 was built and tried: the user found it too narrow, the same verdict 560 had on
  2026-11-20 ([card-layout](../card-layout/IMPLEMENTATION.md)).
- Everything around the prose keeps its size: the folded "Worked for" line, cards, the actions row, code (12pt).
