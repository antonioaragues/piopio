# Chat spacing: the gaps between blocks

Designed and built 2026-12-31. The user compared a Piopio conversation with one in Claude and found Piopio's full
of blank space. [options.html](options.html) draws the conversation from their capture twice: with the gaps the
transcript uses today, and with a proposal. "Ver huecos" colours each gap and labels it in points.

## Where the space went

- **The actions under an answer were always reserved.** A turn's last answer was followed by 12 + 26 + 18 pt
  (`answerFooter` → `actionsLine` in `ItemRenderer.swift`), though the strip only showed on hover.
- **Your message reserved 28 pt** under its bubble for the same kind of strip (`userFooter`).
- **Each kind of block brought its own spacing:** folded rows 28 tall with 2 before and 12 after, side-conversation
  rows 36 tall with 2 and 4, notes 6 and 14. The rhythm changed row to row.

## What changed

- A turn ends with a 26 pt gap: its actions row sits right under the text (`ItemRenderer.closeUp` takes the text's own
  spacing away) and shows on hover.
- Your message's actions appear to the left of the bubble on hover, with no strip under it. The bubble carries them
  (`.piopioUserActions`), and `TranscriptDocument.placeBubbleActions` puts one hosted row beside it.
- Quiet rows (folded steps, "Worked for", tool lines, side conversations, notes) are 24 tall, 4 apart, 10 from
  anything else (`TranscriptDocument.spaceQuietRows`). A coordinator's threads keep their own box.
- 10 pt under your bubble; paragraphs inside an answer keep 12, and so does the last one before a quiet row.
