# Ideas from J3 Code (2026-12-30)

[J3 Code](https://github.com/jeremy-prt/j3-code) is a personal, unofficial redesign of T3 Code's interface. The user
asked what of it makes sense in Piopio. The mock-ups, each next to how Piopio does it today, are on
[this canvas](https://claude.ai/artifact/KfW24ijYH4FTdwLb1FKw9e): page "Propuestas" for the first proposals, page
"Dudosas y más UX/UI" for the doubtful ones and the extra sidebar ideas.

Already in Piopio, so not drawn: the answer's footer only after it finishes, the composer moving down on the first
send, thumbnails of the images a tool read, the plan's limits as % used, the grey bubble for your messages.

## What the user chose

- **Yes:**
  - **The worktree the agent makes.** When Claude Code or Codex add a git worktree from their own terminal, the
    conversation follows it at the end of the turn, with a grey line and **Stay on main** to undo.
  - **A smoother live turn.** The status label stays at least 1 s, a "Thinking" between two tools shows only past
    1 s, new tool lines fade in, and the answer's text is written at a steady pace.
  - **Jump to latest** as a 30 pt circle with the arrow, three pulsing dots while an answer is coming, and how many
    messages are queued.
  - **Send now** on a queued message; a command or skill says **Goes when this turn ends** instead.
  - **The image viewer** over the conversation, with the conversation blurred behind and a strip of that turn's images.
  - **Sidebar rows** say how long ago on the right (or the ring or yolk dot), and side conversations hang from a
    line, as a tree.
  - **A translucent sidebar** (glass "A"): the macOS sidebar material, only on the sidebar; it follows Reduce
    Transparency.
- **Only half:** context. The inspector's bar turns amber from 85%; **no ring in the composer**.
- **No:** ✓ Done on hover (hard to know when something is done), the shorter / menu, the whole-window glass theme.
