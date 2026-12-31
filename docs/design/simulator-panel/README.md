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

## Round 2 (2026-12-31)

`Round2.html` ([artifact](https://claude.ai/artifact/22XCi4adg3RB5BvvGquvBh)), after the user saw the panel as built and asked how
to improve it, for the three changes chosen to mock first:

- **1A, the screen at the top:** up against the header, an Apple TV's remote right under it, shorter device names; the
  space left goes to the log.
- **2, the app's log under the screen:** **2A** a drawer (closed: one line with the newest; open: App / Errors /
  Everything, Copy, Clear; a crash opens it on Errors and Send puts the lines in your message) or **2B** a Screen / Log
  tab.
- **3, what the agent does:** **3A** a ring where it touches and a caption with the step on the screen while it drives;
  **3B** the steps in the conversation, folded with a strip of pictures and opened with a sentence, a picture (its
  ring) and a time per step.

**The user chose 1A, 2A and 3** (2026-12-31), built the same day (spec 68 §4.8): `SimulatorPanel.swift` (layout and the
ring and caption), `SimulatorLog.swift` (the drawer), and the transcript's step rows (`Cards.swift`, `ItemRenderer`,
`ToolWords`). As built: the folded line says
"Worked for…" once the turn ends, as every turn's does, and "Used the simulator · iPhone 18 Pro (6 steps)" while it
works or when a step failed. The rest of the mock came later the same day (spec 68 §4.9): the drawer's height drags,
repeated steps fold into "· 3 times", a tap names the words under it ("Tapped “Add a bird”"), and the header's Rotate
Left turns the device.
