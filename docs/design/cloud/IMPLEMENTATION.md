# Settings › Cloud — direction A, as built (2026-12-14)

The user found the Cloud page and its connect sheet "as ugly and bad as they can be" and picked **A · Two doors** of
three directions on a design canvas (claude.ai artifact HMGHJZZQfjgUf384wZCeg2; sources in `concepts/`). B was setup as
steps on the page, C an "Always on" page that leads with each agent's switch. Code: `apps/mac/App/Piopio/CloudSettings.swift`.

**Not connected.** Two cards side by side, each with its own button: **Cloudflare** ("Easiest", one sign-in, free to
try / $5 a month; *Continue with Cloudflare* opens the browser at once) and **Your own server** (*Set Up a Server…*).
Under them, "Either way" says what both share. A Worker you deployed, and an API token instead of the sign-in, are one
line of links.

**Connected.** One status row (Cloudflare or Your own server, ● Running or Can't reach it, address · version, Update,
and a ⋯ menu: Switch to the other, Remove/Delete the server, Disconnect). Then **Always-on agents** (the one waiting
with Continue, the ones up there, *Add an Agent…*), **What they can use** (apps for the cloud, this Mac's apps through
the bridge, GitHub there), and for a server **Your server** (Private only, Backup, Certificate).

**The sheet** opens on the door you picked (`CloudConnectRoute`), so it has no Cloudflare/server tabs and no repeated
bullets. Your own server's three ways are one list (SSH recommended, one command, rent at Hetzner last), with the
chosen way's fields inline.

Deliberate differences from the canvas:
- Switch to the other place is in the ⋯ menu and works only with no agents up there (it disconnects, then opens the
  other's setup); the engine keeps one cloud at a time.
- "What it costs" links to Overview are left out: Settings has no link into the main window's Overview yet.
