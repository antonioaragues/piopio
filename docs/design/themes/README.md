# Themes: Settings › Appearance

Designed and built 2026-12-30. The user asked how themes and UI customisation could work, then compared mockups
([canvas](https://claude.ai/artifact/JCeiDwSK9QpnPTXw72jKTJ): A is the page, interactive; B the themes on the main
window).

## What the user chose

- **A page of its own**, Settings › Appearance, under General. It was a "Look" card at the top of General first; with
  seven themes and a preview it outgrew it. General lost its Appearance row.
- **Themes change colours, never layout.** Seven: Piopio (as it was; first drawn as "Grey", id `grey`), Paper, Slate, Ember, Nocturne (dark and purple,
  after the editor themes people like at night, but not any of them), Midnight (pure black, for OLED) and High contrast.
- **No accent picker.** Each theme brings its link and caret colour; Piopio's is still the system accent.
- **What waits for you can change colour**: the theme's own (yolk in Piopio), or yolk, sky, rose, mint, tangerine. Yolk
  stays the only status colour in chrome, whatever it's painted.
- **Text size** (Small, Default, Large, Larger) scales the conversation's answers, your messages and their code, in
  conversations and Quick Chat. The rest of the app keeps its sizes until it has a type scale.
- **Light or dark belongs to the theme**: System, Light, Dark sit at the foot of the Theme card, beside the chosen
  theme's name, and there's no Appearance row. One choice for every theme. Nocturne and Midnight say "Always dark"
  instead (the user, 2026-12-30: a separate Appearance row next to the themes didn't make sense).
- **The iPhone doesn't follow the theme.**
- **Your own themes** (canvas C and D, built 2026-12-31): one JSON file each in `Application Support/Piopio/themes`,
  under "Yours" in the grid. Only `window` and `text` are needed per mode (`ThemeFile.palette` works out the rest:
  Piopio's grey comes back within a step from its two colours). New theme… copies the chosen theme to "My theme.json",
  picks it and opens it in the editor; Open Themes Folder sits beside the title. A file with a mistake stays as a tile
  that says what's wrong; text that won't read gets a warning and still works. The folder is watched from launch
  (FSEvents), so saving a file changes the app. Unknown names are mistakes, so a typo is named. Left for later:
  importing pi's themes (terminal themes: one mode, 51 colours) and asking Piopio to write one.

## How it works

`PiopioTranscript/Theme.swift`.

- A `Palette` is one theme in one mode: surfaces (`win`, `side`, `card`, `bubble`, `seg`, `field`, `cardField`), text
  (`fg`, `fg2`, `fg3`, `inv`, `invfg`), an `ink` that hairlines, hover fills and tracks are made of at Piopio's alphas
  (times `edge` and `fill`: High contrast's lines are three times as strong), `link` (nil: system accent) and `waiting`.
- A theme has a light and a dark palette; Nocturne and Midnight only dark, and `AppAppearance.apply()` makes the app
  dark while one is chosen.
- What waits for you comes from one colour (`WaitingTones.derived`): the tray's tint is the colour washed into the
  window, its edge a dark shade of it (light) or the colour, faint (dark), its text leans to ink. Piopio's yolk keeps the
  tones [waiting](../waiting/README.md) tuned by hand.
- `Look.shared` holds the choice (UserDefaults `theme`, `waitingColor`, `textSize`; light or dark is still
  `appearance`). Every `DS` colour is a dynamic colour that resolves against the current look when it draws, so a
  colour cached before the change draws in the new theme. They're new objects for each choice, and reading one in a
  SwiftUI body is observed (Observation), so views draw again. AppKit views are told to draw again; transcripts render
  their items again (`Look.didChange`).
- Status colours (green, amber, red, diff backgrounds) and the terminal's palette are the same in every theme.
- Sheets get the theme's window colour (`ThemedSheets`, when one opens and when the look changes); SwiftUI leaves them
  the system's. Visuals and apps take the tokens as CSS variables in a `<style id="piopio-tokens">`, which open pages
  get again when the look changes. The window around the content card (`SideBackground`) reaches under the title bar.
- Left to the system on purpose: alerts, menus, tooltips, switches, focus rings and text selection.
- `ThemeTests` checks Piopio's values didn't move and that every theme reads: fg ≥ 7:1 and fg2 ≥ 4.5:1 on the window,
  links ≥ 4.5:1, High contrast's fg3 ≥ 4.5:1, and the tray's text on its tint in every theme and colour.
