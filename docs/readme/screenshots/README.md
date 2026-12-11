# Screenshots

Captures of the real Debug app with synthetic data (2026-12-11), for the website and the GitHub README.
Each image is in two versions: the window as captured (`*.png`, 2560×1640, 2×) and `framed/` (rounded corners and a
soft shadow on a transparent background, ready to drop onto a page).

| File | Shows |
|---|---|
| 01-overview-spend-year | Overview › Spend, 12 months: monthly bars and where the money went (conversations, Build, agents, automations) |
| 02-overview-spend-month | Overview › Spend, this month: daily bars, forecast, budgets |
| 03-overview-activity | Overview › Activity: messages, files changed, automation runs, the grid of days (cropped above Disk) |
| 04-agent-usage | Overview filtered to one agent (Coach), 12 months |
| 05-chat-chart | A chat that draws a chart (show_visual) with KPIs |
| 06-chat-made-an-app | An app made in a chat (make_app), rendered inline, reading a CSV |
| 07-library | Library: apps, documents, visuals, images, data |
| 08-agent-in-cloudflare | Agent running in Cloudflare (Always on), with its weekly brief |
| 09-agent-creates-automation | Agent creating an automation from chat (the New automation card) |
| 10-automations | Automations list |
| 11-build-claude-code | Build session on Claude Code (Opus 5.5) with the Changes panel |
| 12-build-antigravity | Build session on Antigravity CLI (Gemini 4 Neon) |
| 13-build-codex | Build session on Codex (6.2 Sol) |
| 14-home | Home |
| dark-* | Dark mode versions of 02, 05, 06, 07, 08, 11 |

How they were made: a throwaway `PIOPIO_HOME` with the scripted model (`PIOPIO_FAUX=1`, named "Claude Sonnet 5.5"),
the pretend Claude Code / ACP agents (`PIOPIO_FAKE_CLAUDE_CODE`, `PIOPIO_FAKE_ACP`), the Worker under `wrangler dev`
with its faux model, a usage ledger seeded with a year of rows, and conversations rewritten from the scripted runs
into natural text. Every name, number and message is made up.
