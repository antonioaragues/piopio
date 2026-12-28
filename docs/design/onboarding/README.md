# Onboarding

**2026-12-28 · a shorter nest, proposed and set aside.** [Short.html](Short.html) draws the nest in three to five steps:
Hello with How it works, the plans, the folders and Claude Code's notes only when the scan found some, and the start
with all four suggestions in place of What you'd like. The user chose to leave the onboarding as it is for now.

**2026-12-23 · El nido chosen.** After ten days of changes the first run no longer matched the app. Three ways to fix
it (A, B, C) didn't convince the user, who asked for something progressive and beautiful that says what Piopio is, asks
what you want, and reuses what you have. The fourth, **El nido**, was approved with its cases for an empty Mac.

- Canvas: a private claude.ai artifact (id `11b1ac38-cb30-406b-8d8d-52e3d2e5e851`, page "D · El nido"; A, B and C on
  their own page). Names and data are made up.
- Source: [nido/nido.template.html](nido/nido.template.html), one file for every screen: the `@@…@@` marks pick the
  step. The app's drawing (`NestStage.swift`) uses its paths.
- Renders: [the steps](nido/steps.png) and [an empty Mac](nido/empty-mac.png).

Spec: [54-onboarding](../../spec/54-onboarding.md). The app differs in this: facts are written without "You"; GitHub
isn't in it; the last step's model is a menu; and dark mode, which wasn't drawn, uses dusk skies.

**2026-12-13 · three concepts, B chosen.** A design canvas published as a private claude.ai artifact (id
`WfTWd4Qtjb3KVokUwbdto6`, "Piopio onboarding concepts"); its source is in [concepts/](concepts/) (`canvas.json` and
one `.dc.html` per screen, rendered by the artifact's Design editor, not by a plain browser). Names and data are made
up.

- **A · The first conversation is the onboarding** (Main, A2, A3): the chick talks in a real conversation, the scan
  is a tool line, the model choice is a tray question.
- **B · Meet, connect, launch** (B1–B3): **chosen by the user.** Four drawings while Piopio looks around; one screen
  of what was found, each model checked with a real reply; three first runs chosen from what was found.
- **C · One screen, then Home is the guide** (C1–C3): pick a model, then five First steps on Home, with an egg that
  hatches.

Spec: [54-onboarding](../../spec/54-onboarding.md). It differs from the mockup in one place: B2's summary names one
model for new conversations (54 OB3) instead of routing kinds of work to different models.

**Before (2026-10-25):** [screenshots/](screenshots/) are the four-step welcome of spec 15 §3 (areas, model, set up,
ready), which 54 replaces.
