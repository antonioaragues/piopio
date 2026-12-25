# The coordinator of a project (2026-12-25)

Designs for [spec 61](../../spec/61-coordinator.md): a project can have one conversation that starts a thread for each
piece of work and tells you what needs you. Projects without one stay as they are. The first phase (the menu, the sheet, the sidebar row and the options) is written; the Threads
panel isn't. The canvas, with working
links between the screens, is [here](https://claude.ai/artifact/TTQaHU8Es9bgHHgRVfoQyX). Its contents are invented.

- `Main.dc.html`: the coordinator's conversation with the Threads panel.
- `Thread.dc.html`: a thread open beside it, in the panel's place.
- `Classic.dc.html`: a project without a coordinator, in the same sidebar.
- `Menu.dc.html`: Add Coordinator… in the project's menu.
- `AddCoordinator.dc.html`: the sheet it opens.
- `Options.dc.html`: the coordinator's own … menu: ask before starting threads, and removing it. There's nothing about it
  in the project's settings (the user's call, 2026-12-25).
- `canvas.json`: how the screens are laid out.
