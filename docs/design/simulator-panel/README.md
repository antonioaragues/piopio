# The Simulator panel

`Options.html` ([artifact](https://claude.ai/artifact/15FpwZCoUQDBEJAPJeqD9V)), 2026-12-31: two directions for the
conversation's Simulator tab (docs/spec/68 PN1–PN8, phase S4), before any code.

- **A, a framed device:** the phone in a plain frame of Piopio's own, centered, with Fit / 50 % / 100 % and a row of
  icon buttons under it (Home, Rotate, Light or dark, Picture to the composer, More).
- **B, edge to edge:** the screen inset like the Browser's page (radius 7, hairline), as wide as the panel allows, with
  every control in the header.

Both share the states: who drives (Piopio is using the simulator · Stop / You're using it · Hand back), the device menu
grouped by platform, an Apple TV with an on-screen remote, a device that's off, one that can't be shown (SimulatorKit
not understood), and the steps opened in the transcript.

**The user chose B** (2026-12-31), built in `apps/mac/App/Piopio/SimulatorPanel.swift` on `PiopioSimulator` (spec 68
§4.3). As built: the driving bar takes the Browser's tint rather than yolk (yolk is only for what waits for you); the
device's state dot and version sit beside its menu, since a menu draws only its label's text; Rotate isn't there yet.
The Apple TV's remote (state S3) is built under the screen: arrows round Select, then Menu, Play/Pause and Home.
Android (spec 68 S6) takes the same layout with Back before Home in the header; the device menu groups it as Android.
