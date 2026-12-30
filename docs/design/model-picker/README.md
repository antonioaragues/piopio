# The composer's model picker

`Options.html` (published as an artifact), 2026-12-30: four directions for the picker that opens from the composer's
model chip, after the user found today's (docs/design/grey 11f plus the agents part from
[agent-picker](../agent-picker/agent-submenu.html)) unconvincing.

- **A, a real menu:** one line per item, recent models first, every provider and agent a row with a submenu.
- **B, who runs it, then the model:** tabs for Piopio, Claude Code and Codex; the models of the chosen one below.
- **C, your few, then everything:** opens on your recent or pinned models; "All models and agents" for the rest.
- **D, two columns:** providers and agents on the left, their models on the right.

The user chose A, then asked for Thinking to follow the model: round 2 has A1 (the row shows the model's own levels), A2 (a Thinking submenu) and A3 (a chip of its own). **The user chose A with A2** (2026-12-30), built in `ModelPicker.swift`: the engine sends each model's levels (`ModelInfo.thinking`), and `ThinkingWords` names them, clamps a level the model lacks and cycles ⌘T.

Round 3 (2026-12-30), after the user saw long names cut in a search and disliked the bubble: N1 (results under their provider), N2 (cut in the middle, whole in the tooltip), N3 (a wider menu), and S (a plain menu instead of the popover with an arrow). **The user chose N1 + N2 and kept the popover** (2026-12-31): search results sit under their provider with no word on the right, a name that still doesn't fit is cut in the middle (also in the side menus), and its tooltip gives the whole name and id.
