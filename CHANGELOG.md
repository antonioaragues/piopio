# What's new in Piopio

<!--
One section per version, newest first: "## <version> · <date>". Write it for people who use Piopio (what they can do
now, what changed for them), not as a commit list. scripts/release.sh refuses to release a version without its section
and uses it as the update's notes. The app shows it in the update's preview, on the What's New page after the update,
and in About Piopio.

The shape (docs/design/updates; ChangelogTests checks it):

# A headline: what this version is about

One paragraph, the lead.

- symbol · **Title** · One or two sentences. ![](docs/whats-new/<version>/<name>.png) [Go there](piopio:overview)

### Improvements
- …

### Fixes
- …

The list under the lead holds the highlights: one to three, the first is the big one. Each starts with an SF Symbol
name and a bold title. A picture is optional: an app capture, 2x PNG, with an optional <name>-dark.png beside it, in
docs/whats-new/<version>/ (bundled with the app). Without one, the symbol is drawn on a colour. The link is optional
and goes last: piopio:<page> (overview, library, automations, index:agents…), piopio:settings:<page> (general,
permissions…), or a web address. "### Improvements", "### Fixes" (or "### Also") hold the smaller changes.
-->

## 0.1.0 · 2026-12-11

# The first release of Piopio

A Mac app for working with AI models on your own files, with agents that keep going when you're not looking.

- hammer · **Build** · Open a folder and work on it with Piopio's agent, Claude Code, Codex or Antigravity. Commands
  run in a sandbox, you approve what matters, and you can review, rewind and hand work off to a side conversation.
- bubble.left · **Chat** · Conversations with any model you've connected, with attachments, branches, web search and
  pictures. A project keeps its conversations together in a folder of their own.
- bird · **Agents** · Agents with their own memory, files and automations, that remind you, watch things and ask
  before they act. They can also run in your own Cloudflare account while your Mac is off.

### Also

- **Connectors:** Gmail, Google Calendar, Google Drive, Outlook, Linear, Notion, Jira, GitHub and Sentry.
- **Overview:** what you spend, by model and by kind, and what your agents did.
- **Updates:** Piopio updates itself, and shows what's new each time.
