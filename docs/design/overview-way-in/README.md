# The way into Overview (2026-11-24)

`Sidebar.html` shows three ways to reach Overview once the sidebar stops showing money: A, a row beside Library;
B, a chart button beside Settings in the footer; C, your name opens an account menu. The user picked **B**
([spec 34](../../spec/34-overview.md) OV8). Built in
[MainSidebar.swift](../../../apps/mac/App/Piopio/MainSidebar.swift).

## Round 2 and 3 (2026-12-11)

The chart button read as a second, unexplained icon. `Sidebar-2.html` drew D (your name opens Overview), E (a link on
Home), F (Overview inside Settings) and G (menus and ⌘K only); `Sidebar-3.html` drew H (a live line under your name),
I (your name opens a glance at this month), J (the gear as a menu), K (a row above the footer), L (Piopio's mark at the
top) and M (no Overview: each part moves where you'd look). The user picked **H + I**
([spec 34](../../spec/34-overview.md) OV11), built in
[OverviewGlance.swift](../../../apps/mac/App/Piopio/OverviewGlance.swift), with View › Overview ⇧⌘O.
