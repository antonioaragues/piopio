# Updates and What's New: as built

Built 2026-12-12 from `Design.html` (round 2, with About Piopio as ⑤).

| Design | Code |
|---|---|
| ① Update chip and preview | `UpdateChip.swift` (`UpdateChip`, `UpdatePreview`), in `MainSidebar`'s top row; a yolk dot on the sidebar toggle while the sidebar is hidden |
| ① Restart waits for running work | `AppUpdater.restart()` / `busy` (`Updater.swift`): Build sessions, conversations and agent runs that are running or waiting on you, none when the engine runs in the background. Quitting for the update skips the "still working" alert |
| ② Every change before installing | `SidebarItem.update` → `WhatsNewPage(preInstall: true)` with the appcast's notes (`UpdateInfo`) |
| ③ What's new in 0.x | `SidebarItem.whatsNew(version)` → `WhatsNewPage` (`WhatsNew.swift`); `WhatsNewAtLaunch` opens it once; the row is `WhatsNewRow` |
| ④ Closing | ✕ / right-click on the row, Done in the toolbar or at the end, or 3 days after the update (`WhatsNew.rowLifetime`). Close, Esc and Done go back with `SidebarItem.isTransient` |
| ⑤ About Piopio | `AboutView.swift`, replacing the stock panel (`CommandGroup(replacing: .appInfo)`); Settings › General's What's New and ⌘K "What's New" open it. The Help menu item and the old What's New window are gone |
| Release notes shape | `Changelog.Content` (PiopioKit), checked by `ChangelogTests`; format in CHANGELOG.md's top comment; pictures in `docs/whats-new/` |

How Sparkle fits: `SPUUpdaterDelegate.updater(_:willInstallUpdateOnQuit:immediateInstallationBlock:)` returns true, so
Piopio reminds (the chip) and keeps the block that installs now. With automatic installs off, gentle scheduled reminders
show the chip instead of Sparkle's alert, and its preview opens Sparkle's window ("Download and Restart").

Deliberate differences from the mockup:

- **No "Skip this version"** in the preview: a downloaded update installs on quit anyway. Sparkle's own window still
  offers Skip when automatic installs are off.
- **No website, privacy or acknowledgements links** in About: there's no live site or privacy page yet, and the
  open-source credits need a checked list. About links to the source, issues and the license instead.
- The chip sits by the sidebar toggle (the real sidebar's top row), not by the compose button.
- The update's pictures come from the installed app's bundle, so the preview and ② draw the highlights' symbols until
  the update is installed.
- 0.1.0's section was rewritten in the new shape (headline, Build · Chat · Agents as highlights, the rest under Also).
