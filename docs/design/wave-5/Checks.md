# Wave 5: the audit's open checks, 1–5

The UX audit (2026-12-12) left six scenarios to check before closing it, plus a short user test. These are the
five that can be checked without a real keyboard, VoiceOver or other people. Each ran on 2026-12-13 in a throwaway
copy of the Debug build with made-up data. The captures are in `captures/`, with the user's name masked.

| # | Scenario | Result | Fixed in |
|---|---|---|---|
| 1 | Narrow window with the panels open | **Failed, fixed.** At 900 pt with the sidebar and the side panel open, the trust banner's text broke mid-word, one word per line. | 11b0763 |
| 2 | A long answer with an embedded app | **Passed.** The embedded visual renders in full (no inner scroll), the last line clears the box, and "Jump to latest" (a named button) returns there. The End key needs a real keyboard. | — |
| 3 | The connection drops right after sending | **Failed, fixed.** After the engine restarted mid-answer, the sidebar kept a spinner and "1 running"; the message had no answer and nothing said so. | 880f2d6 |
| 4 | A local and a cloud agent with the same task | **Mostly passed, one fix.** The header tells them apart ("Keep it always on" vs "Always on", the cloud icon), and Pause reaches both. The identity line named only the cloud one's place. | f233dda |
| 5 | ⌘K in a project with a long history | **Passed.** Among 30 conversations with "budget" in their titles, `budget.csv` (older than all of them) comes first, says "From “Monthly budget spreadsheet”", and ⌘↩ opens that conversation. | — |

## 1 · Narrow window with the panels open

The window's minimum is 760 pt, and below 860 pt the sidebar hides by itself, so 760 pt with the side panel open
was fine. The tight case is 860–1000 pt: the sidebar stays and the side panel takes ~300 pt, leaving the middle
column at ~290 pt. There, the trust banner kept its two buttons beside the text and the text broke mid-word
(`1-narrow-900-before.png`). Now, when the text can't keep 260 pt beside the buttons, they go under it
(`1-narrow-900-after.png`). The box, the destination, permissions, send, Review all and Commit… stayed reachable
at every width.

## 2 · A long answer with an embedded app

A conversation with a visual (a 14-row table) and a 40-line answer: while it streams the view follows the newest
line, the visual has no scroll of its own, and the last line ends clear of the box (`2-long-answer-end.png`).
Scrolled up, "Jump to latest" appears and is a named button for VoiceOver. End and Page Down can't be checked from
here: keystrokes sent to an app in the background don't arrive. That goes with check 6, on a real keyboard.

## 3 · The connection drops right after sending

Sending from the box and killing the engine half a second later: the app restarted the engine and kept the message
once, but no answer came, nothing said so, and the sidebar kept a spinner and "1 running" though the new engine said
idle (`3-dropped-before.png`). Now reconnecting clears every conversation's running state (each open one sets it
again from the new engine), and a last message without an answer shows "Your last message has no answer · Ask
again" (`3-dropped-after.png`). Ask again answered it with the message still there once (sessions.regenerate),
and a normal send doesn't flash the notice.

## 4 · A local and a cloud agent with the same task

There's no cloud connected in a test copy, so the local side was seen and the cloud side read in the code:
- **Where it runs:** a Mac agent's header offers "Keep it always on" (its tooltip: "so it keeps going with your Mac
  off"); a cloud one says "Always on" with a cloud icon, in the sidebar too ("Cloud · keeps going with your Mac
  off"). Automations say "Runs on this Mac, only while it's awake" or "Runs in your cloud, with your Mac off", and
  Home's box line says the same (Wave 2). The identity line under the name ended "· Cloud" for a cloud agent and
  said nothing for a Mac one; it now ends "· This Mac" too (at narrow widths that line is cut before it, the header
  chip still shows).
- **Where to stop it:** Pause is in the header's ⋯ menu, the same place for both; for a cloud agent the engine
  forwards it to the cloud. Whether people look there is for the user test (check 8).

## 5 · ⌘K in a project with a long history

30 conversations titled "Budget for the …" and one "Monthly budget spreadsheet" that made `budget.csv`, dated 20
days before all of them (the worst case for "newest first"). Typing "budget": the file is first (a whole-name
match beats a prefix), the conversations follow newest first, and the hint says ⌘↩ opens the conversation it came
from (`5-cmdk-budget.png`); ⌘↩ opened it.

## Left for the weekly block

- **6 · VoiceOver and a real keyboard:** the destination, temporary mode, attachments and send state announced;
  Escape returning focus; End and Page Down in a long answer; Wave 4's hover tooltips and menu items.
- **7 · The agent-promise eval** (packages/engine/test/evals, `agent-promise`): needs a real model.
- **8 · The short moderated test** with two chat users, two developers and two people who delegate recurring tasks.
