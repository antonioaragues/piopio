# Back and forward: what's built

The user picked **A · Beside the lights** from [Options.html](Options.html) on 2026-12-17.

## Built

- **The top bar's controls** (`TopBarControls`, `App/Piopio/PageNavigator.swift`): the sidebar toggle, then ‹ ›, right after
  the traffic lights (78 pt; 14 in full screen). The sidebar's top row and, while the sidebar is hidden, the overlay on
  the content both use it, so the arrows never move. The toggle moved from the sidebar's right edge to here.
- **Page titles with the sidebar hidden** start past the controls: `Shell.collapsedLeading(fullScreen:)` (172 pt, was 112).
- **Update chip**: stays on the right of the row; when the row is too tight (the usual 236–260 pt sidebar), it shows
  only its icon in the same yolk capsule (`ViewThatFits`).
- **History** (`PageHistory` in PiopioKit, tested in `PageHistoryTests`; `PageNavigator` in the app): one step per page
  (`SidebarItem.raw`). Start pages, What's New, the update page and a project (which only redirects) are passed
  through, never returned to. Pages deleted since (conversation, session, agent, board, automation, app file) are
  skipped. Forward empties when you open something new. 50 places each way, per run (not saved).
- **One "back"**: Esc/Close on a start page, What's New, the update page and New Project's cancel now go through the
  same history (`RootView.back()`), replacing the old `previousRaw`.
- **Ways in**: a click on ‹ or ›; holding or right-clicking an arrow lists up to 10 places (name and glyph) to jump to;
  View › Back ⌘[ and Forward ⌘] (disabled when there's nowhere to go); the mouse's side buttons; a trackpad swipe
  (`NSEvent` swipe events, main window only). The tooltip says where it goes ("Back to Home").

## Differences from the drawing

- The shortcuts are in the **View** menu (beside Toggle Sidebar), not a new Go menu.
- The tooltip names the place but not the shortcut: the shortcut's key differs by keyboard layout and the menu shows
  the right one.
- Swipes are the system's swipe events (the "swipe between pages" gesture as the trackpad settings send it); a
  two-finger scroll-tracked swipe like Safari's isn't built, since it would fight horizontal scrolling in code and
  tables.

## Checked

Captures of the Debug build (a re-identified copy, temp home): Back lit after opening a page, a click on ‹ going back
with › lit, the same controls with the sidebar hidden, the compact Update chip; View › Back through the menu bar.
Not checked by hand: the hold/right-click list, the mouse side buttons and the swipe.
