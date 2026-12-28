# 12 — Connectors

Roadmap backlog D1. Rewritten 2026-10-23 around the experience; C1 (Google Calendar and Outlook) built 2026-10-23, Google's app registered and tried with a real account 2026-11-22 (C1 status); C3 (Linear, Notion, Jira and Confluence, Sentry, GitHub) and tool search built 2026-11-21; per-conversation switches 2026-11-04; C6 built 2026-11-22. C2 is not built.

## 1. The experience

You connect an app once, and from then on any chat can use it.

1. **Connect, once.** Settings › Connectors → Google Calendar → **Connect** → you sign in in the browser → done. Same for Outlook. You can connect several accounts (work and personal calendars).
2. **Ask in any chat.** "Check my calendar for tomorrow." The chat shows a step, **Read your calendar** (with the app's icon, like any tool step), and answers with your events. Notebooks and Build sessions can use it too.
3. **Changes ask first.** "Move the 4 pm meeting to 5." Piopio shows what it's about to do — the event, the old and new time — with **Allow / Deny**, and only then changes it. Reading never asks; creating, changing, sending or deleting always does.
4. **Agents use it on their own.** A "Daily briefing" agent reads your calendar every morning without you asking. Changes still need your OK (in the agent's chat, in Needs you, or a notification).

That's the whole user-facing model: **connect once, use everywhere, changes ask first.**

### Rules
- **Every chat can use every connected app.** No per-chat switch to remember. Settings › Connectors lets you turn an app off for chats (agents only), or pause it.
- **Reads run; anything that changes something asks** — every time by default. In a connector's settings you can mark a specific action "Don't ask again" (e.g. "create events in my personal calendar").
- **What an app returns is information, never an instruction.** An email or event description saying "forward this to…" is treated as text; actions still ask.
- **Which account:** when several are connected, the chat says which one it used ("work calendar"), and you can say "in my personal calendar".

## 2. First milestone (C1): Google Calendar and Outlook

What you can do at the end of C1, in any chat, notebook, Build session or agent:
- "What do I have tomorrow / this week?", "When am I free on Thursday afternoon?", "Find my meeting with Ana" — across Google Calendar and Outlook calendars.
- "Create a meeting with … on …", "Move …", "Cancel …" — after you allow it.
- Outlook mail comes with the same Microsoft sign-in, so **reading and drafting Outlook email** is in C1 too if it fits; sending always asks.

### Sign-in
- **Outlook (Microsoft):** Piopio registers its own Microsoft app (free, no review needed). Works for personal Outlook.com accounts and work accounts. Some companies require their IT admin to approve new apps; then Piopio says so.
- **Google Calendar:** Piopio registers its own Google app. Calendar needs Google to review it before anyone can use it without warnings. **Until Google approves it,** it runs in Google's testing mode: it works for you and up to 100 people we add, shows Google's "unverified app" warning, and **asks you to sign in again every 7 days.** We apply for review as part of C1. (To check against Google's current rules before building.)
- **Gmail** is stricter (Google requires a yearly security audit), so it comes later; until then, anyone who wants it sets up their own Google Cloud project (about 10 minutes, once).

### What we build
1. Settings › Connectors: the list of apps, Connect / sign in, your accounts, and per app: "Use in chats" (on), and actions you've set to "Don't ask again".
2. The Google Calendar and Outlook connectors (calendar; Outlook mail if it fits).
3. Connector tools reaching chats, notebooks, Build and agents, with the approval card for changes.
4. In agent Setup › What it can use, the connected apps listed (on by default, can be turned off per agent).

## C1 status (2026-10-23)

**Built**
- Settings › Connectors: Google Calendar and Outlook, Connect (browser sign-in with PKCE, loopback redirect), several accounts per app, Disconnect, Reconnect when a sign-in stops working, "Use in chats", and per action Runs / Asks first / Don't ask / Always asks.
- Tools shared across apps: `calendar_events` (every connected calendar in one call), `calendar_free_time`, `calendar_create_event`, `calendar_update_event`, `calendar_delete_event`, and Outlook mail: `mail_search`, `mail_read`, `mail_draft`, `mail_send`. Readable steps in the chat ("read your calendar").
- Changes ask first: in chats, an approval card (Deny / Allow, don't ask again / Allow); in Build, Build's approval prompt; in agents, the agent's own (durable) approvals. Sending and deleting always ask; inviting attendees counts as sending, and so does an agent changing an event that has guests (2026-12-22).
- Tokens in the Keychain (`connector.<app>.<account>`), refreshed automatically and written back; `connectors.json` keeps only the account list and settings.
- Engine: `connectors/` (hub, Google Calendar, Outlook, tools, extensions), `connectors.*` methods, `sessions.decide`. Tests against a fake Google/Microsoft server: sign-in, tokens in the Keychain, both calendars in one read, approve and decline, token refresh, disconnect, free time.

**Settings redesign (2026-10-23, `docs/design/settings`)**
- Per capability, Runs / Asks first / Off (reading runs, changes ask, deleting is off by default; sending and deleting never run on their own); calendars on or off per account; one page of connected and available apps, where Connect signs in at once with these defaults and then offers Customize (since 2026-12-28, [docs/design/connectors](../design/connectors/README.md); it replaced the Add connector catalog and the connect step before signing in). Details in `docs/design/settings/IMPLEMENTATION.md`.

**Not done yet**
- **Microsoft's OAuth app is registered (2026-12-09)** and built in (setup.md §8), a public client with PKCE. **Tested 2026-12-10** with a real Outlook.com account: sign-in with no Developer setup, and a draft saved after its approval. "Developer setup…" (or the `PIOPIO_<APP>_CLIENT_ID` / `_CLIENT_SECRET` environment variables) still takes a development client.
- **Google's review:** Piopio's Google app is registered (2026-11-22) but still in Testing: only test users can sign in, they see the "unverified app" warning, and they sign in again every 7 days. The review needs a homepage and a privacy policy on a verified domain first.
- Notebooks (topics) don't get the tools yet; chats, Build and agents do.
- Outlook not tried against a real Microsoft account.

**Google registered (2026-11-22)**
- Google Cloud project "Piopio": External, in Testing, Calendar API, scopes `calendar.readonly` and `calendar.events` only. Gmail and Drive scopes stay out of this review: they're restricted and need the yearly audit.
- Its Desktop client ID was in `BUILT_IN_CLIENTS` (`connectors/hub.ts`). **Since 2026-12-11** Calendar uses the agent client instead, through Google's MCP server (§3 C2); its secret goes in from `PIOPIO_GOOGLE_AGENT_CLIENT_SECRET` or the login keychain (docs/releasing.md §4), and a dev build without it takes yours from Developer setup.
- **Tried with a real Google account**, through Developer setup: signing in, reading the week, free time, creating, moving and deleting an event with their approval cards.

## Linear: the first app with its own server (C3, 2026-11-21)

Linear is the first connector whose tools come from the app's own MCP server (§4), and the pattern the rest of C3
follows (GitHub, Notion, Sentry, Atlassian).

**What you can do.** In any chat, Build session or agent: "what's assigned to me?", "find the login bug", "file this
in Linear for the ENG team", "comment on ENG-12 that it's fixed". Finding and reading runs; creating, changing and
commenting ask first; deleting is off until you turn it on, and even then it asks.

**Sign-in.** Settings › Connectors › Add › Linear › **Sign in with Linear…** → Linear's page in the browser → done.
There's no Piopio app to register with Linear and nothing to review: Linear's server registers Piopio on the spot
(OAuth 2.1 with dynamic client registration). One sign-in is one Linear workspace; signing in to another workspace
adds a second account, and then the tools take an `account` argument.

**How it works.**
- A connector is either an **API connector** (Google Calendar, Outlook: our OAuth client, our tools) or an **MCP
  connector** (`kind: "mcp"`: the server's URL, the prefix for its tools, Settings' labels). `connectors/linear.ts`
  is the whole Linear connector.
- pi's MCP client (`@earendil-works/pi-mcp`) does the OAuth: discovery, registration, PKCE, the loopback redirect and
  refresh. Its state (the registered client and the tokens) is kept in the Keychain as `connector.linear.<user id>`,
  never in `connectors.json`.
- The server's tools reach conversations as `linear_<tool>`. Linear doesn't publish its tool list, so each tool is
  sorted by what it does: a clear verb in its name first (`delete_`, `retire_`, `merge_` delete; `save_`, `create_`,
  `update_`, `share_`… change), then the server's `readOnlyHint` / `destructiveHint`, then read verbs (`list_`, `get_`,
  `search_`, `whoami`); anything else counts as a change and asks. Names come first because Linear marks its upserts
  (`save_issue` creates or updates an issue) destructive: trusting the hint left creating issues in Delete, off, in the
  first real run. Settings shows three rows: **Find and read**, **Create and change**, **Delete**.
- Linear offers about **70 tools** (~100 KB of descriptions and schemas). Thirteen everyday ones go to conversations
  up front (issues, comments, projects, teams, users, statuses, labels, cycles; ~30 KB); the rest wait for **tool
  search** (below).
- Permissions are kept per row (`linear.read`, `linear.write`, `linear.delete`), not per tool, so a tool Linear adds
  later follows its row. A tool that's Off isn't offered to the model at all.
- The tool list is kept in `connectors.json` so a conversation gets the tools without waiting for Linear, and is
  asked for again each time the engine starts. Who signed in comes from Linear's `get_user` tool ("me").
- When Linear refuses the tokens (Linear's refresh window is 25 days), the account shows "needs you to sign in again"
  in Settings, like Google and Outlook.
- **An ended sign-in shows before its first use** (2026-12-23). Google lists its tools to anyone, so asking for them
  at start didn't notice one. Tokens past their time are now renewed when the app lists the connectors (at most every
  ten minutes) and after a wake; only a refusal marks the account, never a missing network (`checkSignIns`). When a
  tool of the latest turn hits it, the composer offers **Sign In Again**, beside Settings.

**Not done yet.**
- Tried against a real workspace on 2026-11-21: sign-in, who signed in (`get_user` "me"), reads, and creating issues
  (after the name-first sorting above) work. The engine test uses a fake Linear
  that marks `save_*` destructive like the real one: sign-in, a read, tool search in a chat and an agent, approvals, "Don't ask again",
  disconnect.
- Linear **as a trigger** (a label or an assignment starts a session) needs Linear to send events to a server; that
  waits for the user's own Cloudflare Worker (13, 30), since Piopio has no backend.
- A custom MCP connector from Settings (an address plus sign-in, §4 "Adding your own") can reuse this path; it isn't
  offered yet.

## Tool search, and the rest of C3 (2026-11-21)

**Tool search.** An app's tools outside its everyday set aren't offered up front: the model finds them with pi's
`tool_search` ("linear document", "notion database") and they're offered from then on, in that conversation. They're
real tools once found (their own schema, the same ask-first rules), unlike the `linear_more` gateway this replaced.
- Chats and Build: the tools are registered with `exposure: "deferred"` and the app as their namespace (what
  `tool_search` ranks by, with their descriptions); Piopio turns `tool_search` on when an app has deferred tools. A chat
  setting its tools for a mode leaves deferred ones for search, keeping those it already loaded.
- Agents: the same tools with `deferred: true`, and pi-durable's `tool_search`. The agent's app tools are rebuilt
  when they change, so an app connected while the agent is open reaches it (before, an agent only got app tools when
  a calendar or mailbox was connected, so Linear alone never reached agents).
- Which tools are up front: a connector's `core` list; without one, all of them when there are 12 or fewer, else none.
- The prompt says connected apps have more tools than listed, and to find them with `tool_search`.

**The other apps.** Each is one file in `connectors/`, the same MCP connector as Linear:

| App | Server | Sign-in |
|---|---|---|
| Notion | `mcp.notion.com/mcp` | Browser, dynamic client registration; one workspace per sign-in |
| Jira & Confluence | `mcp.atlassian.com/v2/mcp?tools=all` | Browser, dynamic client registration; the sites picked on Atlassian's page |
| Sentry | `mcp.sentry.dev/mcp` | Browser, dynamic client registration |
| GitHub | `api.githubcopilot.com/mcp/` | No browser: GitHub registers no clients on the spot, so it uses Piopio's GitHub sign-in (the GitHub CLI's, or the token in Settings › Git & GitHub) |

- Tool names lose the app's own prefix (Notion's `notion-search` is `notion_search`), and the first word decides what a
  tool does in camelCase too (Atlassian's `getJiraIssue` reads, `createJiraIssue` changes).
- Who signed in comes from each app's own tool (`notion-get-self`, `atlassianUserInfo`, `whoami`, `get_me`): an id and
  an email, login or name in its answer.
- **Atlassian's second server** (2026-12-28). The first starts giving the second's tools on 2027-03-01, so Piopio moved before.
  A sign-in made for the first isn't taken by the second: the app says to sign in again (`refusesFrom`). `tools=all`
  lists every tool as itself; otherwise most are behind a `discover` and an `execute`, which would hide what a call does
  from the permissions. The server offers scopes for Trello, Loom, Bitbucket and more, and Piopio asks only to read, search and
  change Jira and Confluence: nothing that deletes or manages.
- Notion, Atlassian, Sentry and GitHub are tested against a fake server only (GitHub's token path too); none has been
  tried with a real account yet, so their core lists and who-signed-in may need adjusting on first real use, as
  Linear's did.

## 3. After C1
- **C2:** Gmail (own Google project for now), Google Drive, Slack. **Decided 2026-12-10 (the user): Google's
  connectors move to Google's own MCP servers**, since from 2027-02-01 Google expects external agents there and REST
  drops to its lowest quota ([research](../research/connectors-google-slack-2026-12.md)). **Built the same day:**
  - **Gmail and Google Drive** as MCP apps (`connectors/google-mcp.ts`) on `gmailmcp`/`drivemcp.googleapis.com/mcp/v1`
    (on `/mcp/v1self` until 2026-12-11, see Google's questions below). Piopio asks before changes itself, by each tool's
    kind.
  - **A third way for an MCP app to sign in** (`mcp.client`): Piopio's own OAuth client, as API apps have, through
    pi-mcp's pre-registered client. It uses Google's OpenID metadata, PKCE, a loopback redirect, and the secret at the
    token step. Who signed in comes from userinfo. Google offers no client registration, so this is needed.
  - **A "send" group for MCP apps** that have tools going out in the user's name: Gmail's send, reply and forward,
    Drive's access requests. They ask, or are off, never run on their own.
  - Needs a second client marked for AI agents (setup.md §7.7). Until it's built in, Developer setup holds yours.
    **Gmail tested 2026-12-11** with the user's real account through Google's server; Drive not tried yet.
  - **Google Calendar on its MCP server (built 2026-12-11).** It stays an API app inside Piopio: the calendar tools,
    Apps and the calendars card still read Google and Outlook through one `Calendar` (C1). Only what's behind it
    changed: `connectors/google-calendar.ts` calls `calendarmcp.googleapis.com/mcp/v1`'s `list_calendars`,
    `list_events`, `get_event`, `create_event` and `update_event`, one connection per read, with the agent client.
    Piopio's attendee list becomes the server's added and removed attendees. `list_calendars` doesn't say which
    calendars Google shows: your own (its id is your address) and the ones you subscribed to start on, Google's
    holidays, birthdays and week numbers off. Deleting goes through the Calendar API with the same token: Google asks
    for each delete, and Piopio already has. Calendar accounts signed in with the old client sign in again once.
    Recurring events come one per occurrence (seen with a real account).
  - **Google's questions (form elicitation), built 2026-12-11.** On `/mcp/v1self`, the endpoint for hosts that can't
    answer questions, Google refused what it would have asked about: with a real account, calendar events owned
    outside the account (invitations from other organizations, a shared calendar, a subscribed one) made it refuse
    whole `list_events` ranges and `list_calendars` ("one or more calendars are restricted by DLP or grounding
    policies"), so a whole calendar read as empty; Google's approvals guide says Gmail searches there leave such mail
    out without saying so. Others hit the same that week (nebari-dev/tapas#151, nightly-labs/openbot#27917). So all
    three apps moved to `/mcp/v1` and Piopio declares form elicitation (pi-mcp 1.8.0 answers it, on the stateless
    revision's `input_required` and on server requests alike). A question goes to the conversation's approval card
    (`elicitWith` in `connectors/tools.ts`): Allow is Google's "allow once", Always allow its "always allow this tool"
    (remembered by Google for Piopio's agent client, not by Piopio, and the card says so), Don't allow its "don't
    allow". One card per tool call, however many reads it makes. With no one to ask (Settings, Apps), the question is
    declined. **With the real account, `/mcp/v1` read the whole week without asking at all:** 23 events across the
    main, shared and subscribed calendars, nothing withheld, in about a second.
  - **Sign-ins follow the move.** pi-mcp keeps the server's address with an MCP sign-in, and renewing a token
    discards a sign-in saved for another address: when the first token ended after the move, Gmail asked the user to
    sign in again. A saved sign-in now goes to the app's new address when it's on the same origin (`carryOver` in
    `connectors/hub.ts`), without the old address's discovery; a changed secret also closes the account's MCP
    connection. **Gmail tested on `/mcp/v1` 2026-12-11** with the real account: a search returned recent threads from
    senders outside the account.
  - **What's left of the fallback.** When a question is declined, or Google still refuses, the read goes on around it:
    the calendar list from the Calendar API (names and colours only), a refused range read a day at a time and refused
    days halved (`readAround`, up to about 35 reads a calendar), and what stays refused said as hours ("Google withheld
    its events from Fri 11 Dec, 13:11 to 14:05"). Free time names what it couldn't check.
  - Slack waits until after the launch (its server needs a published Slack app).
- **C3:** Linear, Notion, Jira and Confluence, GitHub, Sentry (built, above); Datadog next — apps with official servers you sign in to directly.
- **Later:** a gallery others can add to, then a marketplace (§5).

### The list we'd offer
| Area | Apps |
|---|---|
| Calendar and email | Google Calendar, Outlook (calendar and mail), Gmail, Apple Calendar and Reminders (already in, for agents) |
| Files and docs | Google Drive, OneDrive and SharePoint, Dropbox, Notion, Confluence |
| Chat | Slack, Microsoft Teams |
| Work and tasks | Jira, Linear, Asana, Todoist, Things |
| Dev and ops | GitHub, GitLab, Datadog, Sentry, PagerDuty, Grafana |
| Business | HubSpot, Salesforce, Zendesk, Stripe |
| Personal | Home Assistant, Spotify, Obsidian |

Most of these now run official servers that speak MCP with their own sign-in (GitHub, Atlassian, Linear, Notion, Slack, Sentry, Datadog, Asana, HubSpot, Stripe…). Google offers official servers for Gmail, Calendar and Drive in preview; Microsoft's own Outlook server is only for organizations with Microsoft 365 Copilot, so Outlook goes through Microsoft Graph.

## 4. Under the hood (modular)

Each app is a **connector**: a small folder that Piopio reads, so adding Datadog or Jira never means changing the rest of Piopio.

> **Since C3 (2026-11-21):** as built, each connector is one file in the engine's `connectors/` (`connectors/linear.ts` is the whole Linear connector), not a folder with a `connector.json`. The folder below is the design.

```
google-calendar/
  connector.json   name, icon, how it signs in, where its tools come from, which actions change things
  icon.png
```

- **Where the tools come from:** the app's own MCP server on the internet (most apps), a small server we write or bundle (Google Calendar and Outlook through their APIs in C1), or the Mac app itself (Apple apps).
- **Sign-in:** OAuth through the browser, an API key, or nothing; tokens in the macOS Keychain, refreshed automatically; several accounts per app.
  > On the Mac. The cloud and a Piopio Server sign in separately and keep their own tokens; nothing is copied off the Mac's Keychain (30 CT2, 33 §6.1).
- **Which actions change things:** the connector marks each tool as reading or changing (or sending, or deleting). That's what decides whether Piopio asks first. When a connector doesn't say, Piopio assumes it changes things and asks.
- **Plumbing:** pi's own MCP client (`@earendil-works/pi-mcp`, already installed) connects and signs in; the sign-in steps show in the same sheet as model providers; the tools reach chats, notebooks and agents (pi-durable) and Build (pi) from one place, found through tool search when there are many.
  > **Since 18 §15 (2026-11-15):** a chat is a pi SDK session, not pi-durable; only agents run on pi-durable. Notebooks are gone (18 §11).
  > **Why the apps' tools are Piopio's own tools and not pi's MCP extension (looked at again 2026-11-26).** pi-coding-agent has a built-in MCP extension, and Build and chats load it for the servers in `mcp.json`. The connector apps don't go through it, on purpose:
  > - Agents run on pi-durable, which has no MCP extension. Their tools have to be made by hand from pi-mcp's client, as pi-mcp's README describes. Moving only Build and chats to pi's extension would leave two implementations of the same apps, with different tool names in each.
  > - What Piopio adds sits around each call: several accounts of one app behind one set of tools (the `account` argument), a permission per kind of action with an approval card, and tokens in the Keychain. In pi's extension that would be one server per account, a name map from `mcp__<server>__<tool>`, and a `tool_call` gate.
  > - Kept from pi: pi-mcp's client, its OAuth helpers, its content conversion and size limit, and pi's `tool_search` and deferred exposure. Since 2026-11-26 an image in a tool's answer goes on to the model as an image (it was flattened to the word "[image]").
  >
  > Still worth doing with pi, and what each needs from it:
  > - **An MCP extension for pi-durable.** With it, both runtimes could share pi's, and the points above would be worth solving once.
  > - **Keychain tokens and in-app sign-in for your own MCP servers** (today: `mcp-auth.json` in pi's folder, and "sign in with `pi mcp` in a terminal"). `createMcpExtension` takes a `credentials` store, but pi doesn't export its class (`McpOAuthCredentialStore`) or `signInMcpServer`, and the package's exports block reaching them. Ask upstream to export both.
  > - **Resources and structured results** from the apps' servers: pi's extension has them; the hand-made tools carry text and images only.
- **Adding your own:** Settings › Connectors › "Add a custom connector…" takes an MCP server address or a connector folder. The existing "MCP servers" settings move here.

## 5. Marketplace (later, not now)

The same connector folders, listed in a gallery with trust labels — **Official** (us or the app's maker), **Verified** (reviewed), **Community** — showing what each one can read and change before you install it. Sources: our own curated list, plus the official MCP Registry labeled Community. Nothing in C1 depends on this; the folder format just keeps the door open.

## Sources (read 2026-10-22)
[Google's MCP setup guide](https://developers.google.com/workspace/guides/configure-mcp-servers) · [Workspace updates, May 2026](https://workspaceupdates.googleblog.com/2026/05/agent-tools-and-security-updates-for-workspace-developers.html) · [Scalekit on Outlook MCP](https://www.scalekit.com/blog/outlook-mcp-vs-api) · [Datadog MCP setup](https://docs.datadoghq.com/mcp_server/setup/) · [GitHub remote MCP GA](https://github.blog/changelog/2025-09-04-remote-github-mcp-server-is-now-generally-available/) · [openhelm.ai remote MCP list](https://www.openhelm.ai/blog/best-remote-mcp-servers-2026) · [DataCamp remote MCP servers](https://www.datacamp.com/blog/top-remote-mcp-servers)

## Per conversation (2026-11-04)

A conversation can turn a connected app (or an MCP server) off for itself only, from the composer's + menu or Build's
Summary column: `sessions.configure { toolsOff: ["connector:google-calendar", "mcp:github"] }`. Settings still decides
what's on; the per-conversation list only takes things away. See docs/design/session-panel (step 3).


## When an app isn't there (C6, 2026-11-22)

A Build session that had used Linear lost it overnight (Linear was disconnected). `tool_search` found nothing, so the
model asked one of the user's agents (Pinpin) whether it had Linear. That's the wrong move. If an app is missing, the
model tells the user how to get it back. If the user turned an app off, that was their choice, and nothing should get
around it.

- **The prompt names what's missing, and why.** Every conversation's *Connected apps* section lists the apps it can't
  use: not connected (connect in Settings › Connectors), not allowed in conversations (Settings › Connectors), or
  turned off for this conversation (its Tools). An agent sees only the first reason. `unavailable()` in
  `connectors/tools.ts` builds the list.
- **Tell, don't work around.** When a task needs a missing app, the model says what's missing and how to turn it on,
  and leaves that part. It never asks another agent to do it. For an app the user turned off, it doesn't reach the app
  any other way either: no API, website or command-line tool. An app that was only never connected stays open to normal
  coding tools (`gh`, `git`) in Build.
- **`ask_agent` is not a way around a limit.** Its description and the *your agents* section both say so.
- **A tool turned off in Settings** answers the same way: tell the user, don't try again, don't get it done another way.

## How a conversation asks (2026-12-10)

While testing Outlook, the user called the chat's approval card ugly: a banner-like card under the activity line, with
a blue dot, the whole action as a bold two-line question, and Deny · Allow, don't ask again · a black Allow drawn as
links in the text. They picked design 2 of `docs/design/approvals/cards.html` (the map of every place that asks, and
the directions, are in `approvals.html` there).

- **One sentence, then what it will write.** The card asks in plain words, with the names in bold ("Save a draft to
  **ana@…** in **Outlook**?"). Under it, on a soft grey ground, is what it will write: the subject in bold, then the
  start of the body, each two lines at most. An app to make shows rows (Reads, Refreshes, Saved in) instead. The
  account goes in grey on the footer's left.
- **The action's own verb.** The footer has Not now as text and one black split button: Save draft, Send, Move, Add
  event, Delete, Make app, or Allow when nothing better fits. Its arrow holds the rarer choices:
  - "*Verb*, and don't ask again", with a line saying exactly what stops asking ("“Write drafts” in Outlook won't ask
    again"). It isn't offered for sending or deleting.
  - "*Verb* all N", while the same action waits more than once (pi runs a message's tool calls together).
  - "Change it first…", which puts the cursor in the composer.
- **The composer answers too.** ⌘↩ gives the main answer to the first card waiting. While a card waits, the
  placeholder reads "Or tell it what to change…", and typing then ↩ answers no with those words as the reason. The
  model gets the reason, and so does the grey line. ⌥↩ still steers, and a /command still sends.
- **Answered, one grey line in the past tense:** "Saved a draft to **ana@…** in Outlook", "Didn't save the draft to
  **ana@…** · “your words”", "… · the turn was stopped". No card stays behind. An allowed app leaves nothing, because
  its live card follows.
- **Drawn as SwiftUI, hosted in the transcript** (`PiopioTranscript/ApprovalCard.swift`), not text with links:
  - the first click on an inactive window reaches its buttons;
  - Tab reaches them;
  - VoiceOver reads the card as one group, "Waiting for you: …", with real buttons;
  - a new ask is announced ("Piopio asks: …. Command-Return: Save draft.").
- **Words from the engine.** The `ask` field of `ApprovalItem` holds the question, the past-tense lines, the verb and the
  quote. Each tool writes its own in `connectors/tools.ts`, and `make_app` builds its own in `runtimes/build.ts`. An
  approval without `ask` asks with its title and Allow: agents' approvals (06 AS1), sites, apps' own MCP tools, and
  older sessions.
- **Where it applies:**
  - Chats: connected apps, sites and `make_app`.
  - Agents' own conversations: AS1 approvals. Their arrow holds the agent's "Always allow …" and Change it first…,
    which replaces Edit….
  - Build keeps its composer tray for commands, diffs and plans (docs/design/plan-flow).
  - Needs you, notifications and the menu bar are as before.
