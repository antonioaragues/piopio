# Claude Code's plan and steering: the screens

The design for [spec 67](../../spec/67-claude-code-plan-and-steering.md) P2, approved by the user on
2026-12-30 and built in P3 (spec 67 §6). Open [Plan.html](Plan.html) in a browser: a working mockup, light and dark, with sample data. The row of
states under the screens switches what Claude Code reports.

1. **Settings › Models.** Claude Code's row in "Agents on this Mac" adds its windows under the row: the 5-hour session,
   the week, and the week of each model that has one, each with a meter, its percent and when it resets. One grey line
   says when Claude Code said it ("As Claude Code said at 14:32"). An API key has no windows. If Claude Code couldn't
   answer, the row is today's.
2. **The model picker.** The agent's second line adds the fullest window that counts for the model it shows, only from
   50 % ("Opus 5.5 · Max plan · 92 % of the session"). Full, it's amber with when it's back ("Session used up · back at
   18:30"). In the models at its side, a model held by its own week shows "back Thu" and the others stay available.
3. **The composer's notice.** Once a window passes 90 %, once per window: "Claude Code's session is 92 % used · it resets
   at 18:30". With a "When one runs out" list it says who goes on next; without one it offers **Choose a model…**.
   ✕ hides it until the next window.
4. **Overview.** Spend already shows plans as tokens. The Claude plan's row adds its windows as a second line, with
   only the nearly full one in amber.
5. **Writing to it while it works (P4).** ⌥↩ on Claude Code: the queue line says **Steering**. A long command keeps
   running in the background, and its card says why ("Still running in the background so Claude Code could read your
   message"). Once read, the message shows in the transcript where Claude read it. A slash command and Codex wait for
   the end of the turn, and the queue line says so ("commands go after the turn", "Codex reads it when its turn ends").

## Choices the spec left open

- **Which window the picker shows:** the fullest of those that count for the shown model (the session, the week, and
  that model's own week), and nothing under 50 %, to keep a list you glance at free of numbers.
- **The notice's threshold:** 90 %, or earlier when Claude Code warns itself (`allowed_warning`), whichever comes first.
- **An old reading:** Settings says when Claude Code said it. The picker and the notice use readings up to an hour old,
  and show nothing beyond that.
- **Colour:** amber from 90 % and when full, as the composer's warnings are. Never red.
