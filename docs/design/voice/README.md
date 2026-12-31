# Voice: dictation

`Dictation.html` ([artifact](https://claude.ai/artifact/Ek6Ze5SWMozqW2aU7h3giY)), 2026-12-31: dictation in the
composer (docs/spec/42 VC1), before any code. Talk mode (VC3) isn't here.

Two ways to show that it listens:

- **A, a capsule in the bottom row** (recommended): the microphone left of Send grows into the level, the time, the
  language (ES, which opens the language menu) and Stop; the box gets a thin red ring. Nothing in the text area moves.
- **B, a strip above the text:** "● Listening · 0:07 · Español ▾ · ⌥⌘D or esc to stop" over the words, the microphone
  solid red. More room for words, but the box grows and shrinks each time.

Both share: grey words while they may still change, at the cursor, with typing at the same time; click or hold
(half a second makes it push to talk, "Let go to stop"); Tidying for a beat, then "Tidied · ⌘Z for the words as heard";
spoken mentions as chips and file names as code only when the agent or file exists; the box's own ↩ and ⌥↩; the
language menu, kept per conversation; first use (one line, then the system's alert), a language downloading, the
microphone refused; holding ⌥Space for Quick Chat already listening; a small microphone after a dictated message's
time; and Settings › Voice under Abilities (language, Tidy, Send when I let go, ⌥⌘D, ⌥Space, Words).

**The user chose A** (2026-12-31), built in `apps/mac/App/Piopio/Voice/` (spec 42 §14) with §12's keys as proposed
(⌥⌘D, holding the button, holding ⌥Space). As built: the listening hint under the box isn't there (the capsule's help
says the keys, and nothing moves); "Tidied · ⌘Z for the words as heard" sits in the box's bottom row; the download
capsule says only "ES · 62 %" with a ring, its full words in its help; the microphone of a dictated message (5b) is in
the row that shows under your bubble on hover, after the time, as the sent mark is.
