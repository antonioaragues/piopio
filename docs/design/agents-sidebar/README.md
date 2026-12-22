# Agents as contacts, and a sidebar that stays short (2026-12-22)

The user chose direction A, agents as contacts in the sidebar, with the pages as icons beside Home. The decisions are
CF33–CF41 in [docs/spec/18 §24](../../spec/18-conversation-first.md). The full canvas, with the directions not chosen,
is [here](https://claude.ai/artifact/1N6wAWrhUC2W5Q5ScE4Gaw).

- `A-Icons.dc.html`: the chosen sidebar. Its top changed the same day: a row per page and a white New (§25, CF42–CF44).
- `A-Fold.dc.html`, `A-Scrolled.dc.html`: folding, and the headings that stay while you scroll.
- `A-Details.dc.html`: the agent's page with its details panel.
- `NewAgent.dc.html`: a new agent, made in its chat.

## In the code

- `apps/mac/App/Piopio/MainSidebar.swift`: the fixed top (`SidebarPages`), the sections and the agent rows.
- `apps/mac/Sources/PiopioKit/SidebarLists.swift`: what unfolds and what a short list keeps (tested in `SidebarListsTests`).
- `apps/mac/App/Piopio/AgentViews.swift` (`AgentPage`) and `AgentDetails.swift`: the page and its panel.
