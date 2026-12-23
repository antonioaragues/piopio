# 30 · The cloud, target state: where things run, and what they can do there

Status: draft 2026-11-19; **the six questions decided by the user the same day (§11)**; **K1 built the same day (§13)**,
checked in workerd (Miniflare) and the app build, not yet on the real account. Mockup: [docs/design/cloud](../design/cloud/Cloud.html).
It extends 13 (Phase 5 plan) with the two goals the user set, and with what a cloud agent can use:

1. **You choose where a conversation runs:** a chat, a notebook or a Build session runs on this Mac or in your cloud.
   *(Since 18 §11, 2026-11-07: notebooks were removed, with the organizer. What this spec says about notebooks, here
   and in §3.1, §4.3, §6, §8 and §10's K2, doesn't apply.)*
2. **Agents can run in the cloud:** an agent starts on the Mac, and you put it in the cloud when you want it always on
   (decided: This Mac by default, §3.3). The app shows and drives cloud agents like local ones.
3. **They can do real things there:** your services (connectors), the web (search, fetch, a browser), a cloud
   machine, and your Mac's apps when the Mac is on. Computer use from the cloud waits (§4.4).
4. **A Piopio app on your phone** shows the same conversations as the Mac: you read them, write in them, approve, and
   take over a hand-off there. Telegram, WhatsApp, Slack and the rest are **add-ons**: extra ways an agent can reach
   you or other people, not the way you use Piopio away from the Mac. (Added 2026-11-19, from the user.)

**A second kind of cloud, decided in 33 (2026-11-21):** a Piopio Server, the engine on a machine you rent or
have, serving the same routes as the Worker. Everything here about "your cloud" applies to it; 33 §3 says what it adds.

It resolves roadmap Q4 ("Where things run") and picks up 05 §"Cloud build sessions", 04's "Move to cloud", 18 CF7
(the location chip), 22 and 23 (browser and computer use) for the cloud, and 02 §5 (the Worker's topology).

## 1. What exists today (2026-11-19)

- **The Worker on a real account:** `piopio-cloud` with one `AgentDO` per agent, running `AgentCore` from
  `@piopio/runtime`: memory, reminders, messages, budget, `/pause`, owner token at the door (packages/cloud README).
- **One agent, `trial`,** made by hand from the personal-assistant template. It answers on Telegram by webhook, and
  its reminders reach the phone with the Mac off.
- **Its tools:** memory, `send_message`, schedules. No connectors, no web, no browser, no Mac apps, no `watch`.
- **Not built:** deploy from the app, the app showing cloud agents, a registry of agents, chats or Build in the cloud.

## 2. The idea in one paragraph

You use Piopio from **two apps**, the Mac app and the phone app, and both show the same conversations. Everything you
talk to has a **place**: This Mac or Cloud. The place decides two things only: whether it keeps going
when your Mac is off, and which of your things it can reach directly. What it *can do* is the same list everywhere
(§4), and each capability says where it really runs: on the Mac, in the cloud, or **through your Mac** (the Mac Bridge,
§5) when it needs something only the Mac has. When a capability can't be reached right now, the agent says so and
waits or asks, instead of the tool silently missing. Channels (Telegram, WhatsApp, Slack…) are optional, per agent,
for when you want an agent in a messaging app or reachable by other people.

## 3. Where things run

### 3.1 The choice

| Kind | This Mac | Cloud | Default |
|---|---|---|---|
| **Chat** (no project) | The local engine, as today | A conversation object in your Worker; reachable from the phone app | This Mac |
| **Notebook** | As today, with its files on the Mac | Its files in R2; the organizer runs in the cloud *(Since 18 §11, 2026-11-07: notebooks and the organizer were removed; this row doesn't apply.)* | This Mac |
| **Build session** | Your folder, or a separate copy (worktree) | A cloud machine (container) with the project's GitHub repo cloned; it works on a branch and ends in a PR | This Mac |
| **Agent** | The local engine | Its own `AgentDO`, always on | This Mac (§3.3) |
| **Automation** (27) | Runs where its owner runs | Same: an agent's in its place; Piopio's in a project on the Mac, or in a cloud session when the project has a repo | Its owner's place |

**Where you pick it:** the composer's location chip (18 CF7), plain text like the other selectors: `This Mac` or
`Cloud`. Its menu says in one line what each means ("Keeps going with your Mac off. Can't open files on this Mac.").
For Build, the same chip offers `This Mac · Separate copy · Cloud`; Cloud is offered only when the project has a
GitHub remote, and the line says which repo and branch it starts from. The chip is hidden until a cloud is connected.

### 3.2 Moving something that already runs

- **A chat:** "Move to cloud" in the conversation's menu copies the transcript and memory up and marks the local copy
  moved (read-only, with a link). "Bring back to this Mac" does the reverse. No running turn moves: the move waits for
  the turn to end.
- **A Build session:** "Continue in cloud" commits the work in progress to a branch (`piopio/<session>`), pushes it, and
  starts the cloud session on that branch with the same conversation. "Continue here" fetches the branch into a
  worktree. Uncommitted, unpushable changes block the move and say why.
- **An agent:** "Move to cloud" / "Move to this Mac" in the info panel's footer (grey 13a's `Keep it always on`):
  definition, instructions, memory, automations and channels move; Telegram's webhook is re-pointed (the cloud reads
  by webhook, the Mac by polling, never both).
  *(As built, §13: the agent page has no info panel (21 §9). **Keep it always on** is a pill in the agent's header,
  beside ⋯; once it's up there it reads **Always on**, and its menu has Move to This Mac.)*
  *(2026-12-13: the question is a review of what the agent uses, before anything moves (`agents.moveReview`, the Mac's
  MoveReviewSheet). Each part is `ready` (goes with it), `setup` (works there once set up: an app not connected for
  the cloud yet, with Connect right there), `mac` (Apple apps and Shortcuts, through your Mac while it's on) or
  `limited` (stays on this Mac, or there it does without): its memory and its provider, its model (a model the cloud
  doesn't offer, anything but OpenRouter, and the one it would use there), automations at a time and the ones that stay
  here, off, Telegram and WhatsApp, the web, connected apps (every agent has the apps connected where it runs; your
  server connects its own), the browser and its sign-ins, kept files and computer use. Moving back says what comes back.
  The Mac's model is kept with the agent (`cloud.model`) and comes back with it, unless another was chosen up there.)*

### 3.3 Agents start on the Mac; you put them in the cloud

**Decided (2026-11-19): new agents are made on this Mac**, even with a cloud connected. Connecting your cloud (Settings
› This Mac & cloud › Cloud, 13 5.2) is still one step with a screen that says what goes there (agents' conversations,
memory, channel messages, connector tokens), what it costs (the free plan to try; Workers Paid, $5 a month, for daily
use), and what you get (agents that answer and run with the Mac off). Then:
- The creation card's "Runs on" row (13b) says `This Mac`, and offers `Cloud` when a cloud is connected.
- An existing agent goes up with **Keep it always on** (grey 13a) in its info panel: "Move to cloud".
- Without a connected cloud, `Keep it always on` explains what it is and links to Settings › This Mac & cloud › Cloud.
  *(2026-12-13: the agent waits while you set up the cloud: once it's connected, Settings says "<agent> is waiting to go
  always on" with Continue, which opens the agent's page with its question. With no agent up there yet, Settings offers
  Choose an Agent.)*
  *(2026-12-13, setting up as it goes: Cloudflare, Rent one and over SSH run as one **operation** the engine keeps in
  `cloud-operation.json` (`CloudOperations`), with its steps (Cloudflare: sending, starting,
  connecting; Rent one: made, installed, paired, model key; SSH: signed in, installed, paired, model key) and what it made
  that may be left (`left`: the rented machine's id, the SSH address; never secrets). The app follows it by
  `cloud.operation` notifications: the connect sheet becomes a bar and one line saying what it's doing (2026-12-23; the
  steps are listed only when it ends without finishing), with **Continue in Background** (the sheet closes,
  the engine goes on, Settings › Cloud shows it) and **Cancel** (`cloud.cancel`: it stops at its next step, and a
  rented machine is deleted, an SSH install removed, each said only once confirmed). An engine that stopped halfway
  finds it `interrupted` when it starts again. One that didn't finish stays in Settings › Cloud with why, **Remove
  <what it left>** (`cloud.removeLeft`) and Dismiss; nothing new starts while something it made may still be there.)*
  *(2026-12-13, **Continue with Cloudflare**: the connect sheet's way in, once Piopio's OAuth client is registered
  (setup.md §14; `cloud.signInOffered`). `cloud.signIn` opens Cloudflare's consent page in the browser (`cloud.auth`),
  you sign in or sign up, choose the account and allow Piopio; the browser comes back to a loopback address on this Mac
  (authorization code with PKCE, a public client: no secret in the app), and the accounts it reached come back. One
  account: the deploy starts at once; several: you pick. `cloud.setup` without a token deploys with the sign-in, whose
  tokens stay in the Keychain (`CLOUD_CLOUDFLARE_OAUTH`); Update renews the access token with the refresh token when it's
  about to expire, and Disconnect revokes it at Cloudflare. The API token and a Worker you deployed yourself are
  under **Other ways**. Scopes, from Cloudflare's own list: `account-settings.read`,
  `memberships.read`, `workers-scripts.edit`, `browser-rendering.write`; no `offline_access` (not listed), so a refresh
  token is used only if one comes, else Update asks to sign in again. Tried 2026-12-13 with the private client:
  the loopback redirect and the deploy work end to end. Not verified: refresh.)*

> **As built (§13, 2026-11-19):** there is no info panel (21 §9). Keep it always on is a pill in the agent's header,
> beside ⋯.

### 3.4 What runs where, drawn (2026-12-21)

Settings › Cloud opens with a diagram: this Mac and its agents, the one place connected (33 PS6) and its agents, and what
they can use (OpenRouter, the apps and GitHub signed in there, and this Mac's Apple apps over the Mac Bridge). A line is
green while it works, dashed while it waits, red when the place doesn't answer. A sentence under it says what that comes
to. **With this Mac off** previews what keeps working and what waits, since a Mac that's off can't show it. A box leads
to its row below. Before a cloud is connected, it shows this Mac and an empty place, above the two doors.

- **It never claims what Piopio doesn't know.** Out of reach, the status lists no agents, so the diagram names the ones
  this Mac moved there and says they *may* be working. A server without its model key promises nothing.
- **It draws only what agents there can use**, from what the rows below already read. It never asks a Cloudflare build
  machine about GitHub: that starts its container, which is billed.
- **Built:** `CloudDiagram` (PiopioKit: states and wording, `CloudDiagramTests`) and `CloudDiagramCard`. Design:
  [Diagram.html](../design/cloud/Diagram.html). Captures: `PIOPIO_DEMO_CLOUD_DIAGRAM=server|worker|down|setup|many|none`,
  each also with `-off`, on `PIOPIO_DEMO_SETTINGS_SECTION=Cloud`.
- **Several machines** (T3 Code's Environments map, where the idea comes from) stay out, as PS6 says: one always-on place
  covers "keep going with my Mac off".

## 4. What a cloud agent or conversation can do

One list of capabilities for every place. Each one says where it runs; the agent is told the same, so it never
promises what it can't do (the `watch` fix of 2026-11-19 is the first case of this rule).

| Capability | On the Mac | In the cloud | Notes |
|---|---|---|---|
| **Models** | Every provider, subscription sign-ins included | API-key providers (OpenRouter, Anthropic, OpenAI…), from the Worker's secrets *(As built, §13: OpenRouter only. An agent whose model is on any other provider goes up with the Worker's default, and the line says so.)* | 29's provider order applies in both; subscriptions stay on the Mac |
| **Memory, automations, messages** | Yes | Yes | Cloud automations fire from the object's alarm |
| **Web search and fetch** | Yes | Yes | The provider's search (OpenRouter's web plugin) or a search connector; `web_fetch` is a plain `fetch` from the Worker |
| **Your services** (connectors, 12) | Local MCP servers and remote ones | **Remote MCP servers**, signed in by OAuth with the callback on your Worker | §4.1 |
| **A browser** | The built-in WebKit browser (22) | **A cloud browser** (Cloudflare Browser Run) | §4.2 |
| **Code, files, scripts** | The project folder, the shell | **A cloud machine** (container) on demand, with a workspace in R2 | §4.3 |
| **Mac apps** (Calendar, Reminders, Mail, Notes, Shortcuts) | Yes | **Through your Mac**, when it's on | §5 |
| **Computer use** (23) | One granted app, attended | **Later** | §4.4 |
| **Channels** (add-ons) | Telegram by polling | Telegram, WhatsApp, Slack… by webhook | Optional per agent; 13 5.3, 5.5 |
| **Other agents** (`ask_agent`) | Yes | Yes, between objects; a cloud agent asks a Mac agent through the Mac | 13 5.4 |

### 4.1 Your services: connectors in the cloud

- **Connect once, choose where:** Settings › Connectors › Google Calendar › Connect signs you in as today. When a cloud
  is connected, the sheet adds one line: `Also for cloud agents` (on by default for remote connectors). On, the cloud
  gets its **own** sign-in (OAuth with the callback at `https://<worker>/v1/oauth/callback`), so no token is copied
  off the Mac's Keychain. Tokens are stored encrypted with `MASTER_KEY` in the registry, refreshed there.
- **What's offered:** remote MCP servers (most services: Google, Notion, Linear, GitHub, Slack…) and the custom ones
  you add by URL. Local MCP servers (a process on the Mac) and Apple apps are reached through the Mac (§5).
- **Rules stay the same:** reading never asks; changing, sending and deleting ask, by the connector's marks (12 §4).
  From the cloud, the ask goes to Needs you in both apps (a notification on the phone), and to a channel as buttons
  only if the agent has one and you asked for it there; the first answer wins.
- **Plumbing:** the Agents SDK's MCP client (`addMcpServer`, OAuth with `authenticating` → `authUrl`), or pi-mcp in
  workerd if it runs there (to check). The tools reach `AgentCore` the same way pi-mcp's do on the Mac.

### 4.2 A browser in the cloud

- **Cloudflare Browser Run** (formerly Browser Rendering): a headless Chromium driven by Playwright from the agent's
  object. The model gets the same `browser_*` tools as on the Mac (22 §3), with the same page map, so its skills don't
  depend on where it runs.
- **Sign-ins and payments are hand-offs,** as on the Mac (22 §4.3): the agent stops and asks you to take over. In the
  cloud you take over in **Live View**, Browser Run's real-time view of the session, opened from the app (a pane like
  the Mac browser's), from Needs you, or from the phone app, where Live View opens full screen. The agent resumes when you hand back
  (Browser Run's structured hand-off).
- **Profiles:** one per agent, so a site you signed in to stays signed in for that agent. Whether Browser Run keeps
  cookies across sessions, and for how long, is not verified (§12); if it doesn't, the profile's cookies are saved
  in the agent's storage, encrypted, and restored at the start of a session.
- **Levels per site** (22 §4.4) are decided by the engine, so they're the same in the cloud.
- **Cost:** browser hours. Workers Paid includes 10 hours a month, then about $0.09 an hour (third-party figure, to
  check); a session closes after 60 s idle unless kept alive. Settings › This Mac & cloud › Cloud shows the hours used.

### 4.3 A cloud machine: code, files, Build

- **One container per session that needs it,** started on demand with the Sandbox SDK from the session's object:
  a shell, files, git, the language toolchains in the image. It sleeps when idle and **its disk is fresh after
  sleep**, so work lives in git (Build) or in R2 (a notebook's or an agent's workspace), never only on the machine.
- **Build in the cloud:** the session clones the repo (a GitHub token from the GitHub connector), works on its branch,
  runs the checks, commits and pushes, and opens a PR. The conversation, diffs, approvals and review work as in Build
  today; "Open in Zed" becomes "Continue here".
- **For agents and chats:** the `code` capability (run a script, make a chart from a CSV, convert a file) uses the
  same machine with an R2 workspace. Without it, codemode (sandboxed JS in the Worker) covers small things.
- **Cost:** CPU and memory per 10 ms while awake (Workers Paid includes some). The session's footer shows it.

### 4.4 Computer use: later

> **Since 48 (2026-12-12, draft):** the options below are weighed in
> [48-computer-use-build-and-cloud.md](48-computer-use-build-and-cloud.md) §4–§5.

**Decided (2026-11-19): not now.** Cloud agents and conversations don't get computer use in these phases, neither
through the Mac Bridge nor on a cloud desktop. The options, for when it comes back:
- **Through your Mac:** a cloud agent drives one of your Mac's apps over the Mac Bridge, attended, with 23's grants.
- **A cloud desktop:** a Linux desktop in a cloud machine, for what the cloud browser can't handle. Cloudflare
  deprecated the sandbox's built-in desktop, so we'd build it.

## 5. The Mac Bridge

The link that lets cloud work use what only your Mac has.

- **What it is:** when the app is open (or the engine runs in the menu bar), the local engine keeps one outbound
  WebSocket to the Worker (no port opened on the Mac). The Worker routes `app.tool` requests from cloud objects to it,
  the same reverse requests the Mac's own agents use (03 §3.12, 22 §8).
- **What goes through it:** Mac apps (Calendar, Reminders, Mail, Notes, Shortcuts), local MCP servers, files on the
  Mac you've granted, asking a Mac agent, and the phone app's requests for conversations that live on
  the Mac (§6).
- **When the Mac is off or asleep:** those tools stay listed with `needs your Mac`. A call returns at once with that,
  and the agent says so ("I'll add it to your calendar when your Mac is back on"), parks the step, and it runs on
  reconnect, or asks you. Nothing is queued silently for more than a day.
- **Who may use it:** your own cloud objects only (the Worker's owner token, plus a per-Mac key the app makes at
  connect). The grants are the Mac's: a cloud agent gets Calendar only if that agent has Calendar on.
- **Status:** Settings › This Mac & cloud › Cloud and the sidebar footer (`This Mac · reachable from the cloud`).

## 6. The Piopio app on your phone

*(Since 2026-12-17 the phone app is [57](57-phone-app.md), a draft to confirm, which replaces this section. The main
change: notifications go through a small relay run by Piopio, because Apple's key can't be given to every user's
Worker, where §8 and CT6 put it.)*

The second client, not a channel. It shows what the Mac app shows, sized for a phone.

- **What's in it:** Home (what needs you, what's running), your agents, chats, notebooks and projects' sessions, each
  conversation as on the Mac: the transcript, processing lines, visuals, approvals in the composer tray.
- **What it can reach:**
  - **Cloud items, always.** The phone talks to your Worker's gateway directly, so they're live with the Mac off.
  - **Mac items, while the Mac is on,** through the Mac Bridge (§5): the gateway relays the phone's requests to the
    Mac's engine. With the Mac off they show their last state, read-only, with `On your Mac · off`, and "Move to cloud"
    is offered for a chat (it moves when the Mac is back) or "Continue in cloud" for a Build session with a branch.
- **What you do there:** write, start a new chat (in the cloud by default from the phone), approve or deny, answer an
  agent's question, take over a hand-off (Live View full screen), stop a run, read a diff and merge a PR.
- **Notifications:** what needs you and what an agent sends you on its own arrive as push notifications, sent by the
  Worker through Apple's push service. An approval can be answered from the notification itself.
- **Sign-in:** pair the phone from the Mac (Settings › This Mac & cloud › Cloud › Add a phone shows a QR code). The
  phone gets its own device token, which you can revoke; the owner token never leaves the Mac.
- **Built with:** SwiftUI, sharing the Mac app's models, protocol client and transcript views; the Engine Protocol over
  the same gateway socket.
- **Without a cloud:** the phone app needs one (it's the always-on part); before you connect it, it says what it's
  for and how to connect from the Mac.

## 7. What you see

- **Badges, not colors:** a small `cloud` glyph in `fg2` next to cloud agents and conversations in the sidebar
  (grey's "no decoration" holds: no chips). Toolbar subtitle: `Cloud · keeps going with your Mac off`.
- **Composer:** the location chip (§3.1).
- **Agent info panel (13a):** footer `Haiku 5.5 · Cloud · $0.31 this month`; the **Can** list shows each capability
  with where it runs when it isn't plain (`Calendar · through your Mac`, `Browser · cloud browser`), and a grey
  `needs your Mac` while the Mac is away.
  *(Since 21 §9 the agent page is Chat · Setup, with no info panel. As built in §13, "Cloud" is in the line under the
  agent's name, with a `cloud` glyph in its header.)*
- **Settings › This Mac & cloud › Cloud:** the account and Worker, the Mac Bridge's state, usage this month (requests,
  duration, browser hours, machine time, models), the agents and conversations up there, Disconnect.
- **Needs you:** approvals and hand-offs from the cloud, with where they come from, in both apps.
- **Channels, when an agent has one:** approvals as buttons (Approve / Deny) there too, if you choose; never instead
  of the app.

## 8. Under the hood

- **One socket per app:** `GET /v1/ws` goes to a gateway (the Worker plus `RegistryDO`) that fans out to objects
  over RPC (13's open item), instead of one socket per agent.
- **CloudLink in the local engine:** the app keeps talking to its local engine only; the engine relays `sessions.*`
  for cloud refs (`location: "cloud"` on the ref) to the gateway, and merges the lists. The app needs no second
  connection, and works offline with the cloud's items marked unreachable.
  *(As built, §13: a cloud agent's catalog entry has `cloud`, and the engine keeps one socket per cloud agent; the
  gateway waits for K3.)*
- **The phone app** connects to the gateway directly with its device token. Requests for Mac items are relayed over the
  Mac Bridge; the gateway knows which items live where from the registry.
- **Push:** an APNs key (from your Apple developer account) is a Worker secret; the registry keeps each phone's push
  token. Notifications carry a title and a short line, not the conversation.
- **Objects:**
  - `RegistryDO`: agents and their definition versions, cloud conversations, routing (bots, numbers), connector
    tokens and channel credentials (encrypted), deploy history, the Mac Bridge's connection.
  - `AgentDO`: as built.
  - `ConversationDO`: a cloud chat or notebook, a pi-durable session like the Mac's chats, with no agent around it.
    *(Since 18 §15, 2026-11-15: the Mac's chats are pi SDK sessions, not pi-durable; agents stay on pi-durable.
    Notebooks were removed on 2026-11-07, 18 §11.)*
  - `SessionDO` + container: a cloud Build session (pi-coding-agent in the container, its events relayed by the DO).
- **Bindings:** `BROWSER` (Browser Run), `SANDBOX` (containers), `FILES` (R2).
- **The timeline:** moves into `@piopio/runtime` (13's open item), so the Mac and the cloud draw the same items.
- **Tools say where they run:** each tool gets a `where: "anywhere" | "mac" | "cloud"` and `engine.hello` reports what a
  host serves; `AgentCore` offers a tool only where it can run or reach it, and marks bridge tools `needs your Mac`
  when the bridge is down.

## 9. Security and data

- **Your account, your data:** everything in the cloud is in your Cloudflare account. Model calls go from Cloudflare
  to the provider, as they go from the Mac today.
- **Doors:** the owner token for the Mac app and the Mac Bridge; a revocable device token per phone; channel webhooks by their own secrets; OAuth callbacks by
  state; nothing else open (as built).
- **Secrets:** Worker secrets for `OWNER_TOKEN`, `MASTER_KEY` and model keys; connector and channel tokens encrypted
  with `MASTER_KEY` in the registry, never in transcripts (the Telegram token interception is the pattern).
- **What pages and tool results say is data** (22 §4.5): the same rule and prompt in the cloud.
- **Leaving:** Disconnect offers "Bring everything back to this Mac" before deleting the Worker's data.
  *(As built, §13: Disconnect is refused while an agent or a conversation is there; when the cloud doesn't answer, it
  says what's lost and can leave them behind.)*

## 10. Phases

Decided order (2026-11-19): chats in the cloud before the phone app, so the phone has agents and chats to show from
its first day.

| Phase | What | Shows it works |
|---|---|---|
| **K0** · done | One agent in a Durable Object, Telegram by webhook, reminders with the Mac off | `trial` on the account |
| **K1** · agents from the Mac app | Settings › This Mac & cloud › Cloud connect and deploy (13 5.2), `RegistryDO`, the gateway, CloudLink, badges; Keep it always on / Move to this Mac; Cloud in the creation card | An agent made on the Mac and moved up runs its automations with the Mac off, and its conversation shows in the Mac app |
| **K2** · chats in the cloud | `ConversationDO`, the location chip for chats and notebooks, Move to cloud / Bring back *(Since 18 §11 and §15: no notebooks, and the Mac's chats are pi SDK sessions since 2026-11-15, so `ConversationDO` as written in §8 predates that.)* | A chat started in the cloud keeps answering automations and messages with the Mac off |
| **K3** · the phone app (iPhone) | Pairing by QR, device tokens, Home and the conversation list, the transcript, the composer and its tray (approvals, questions), push notifications | With the Mac off, you write to a cloud agent and a cloud chat from the phone, and a reminder arrives as a notification |
| **K4** · capabilities anywhere | Web search and fetch, remote connectors signed in from the Worker (OAuth), tools with `where` | "What's on my calendar tomorrow?" from the phone, answered from Google Calendar, with the Mac off |
| **K5** · the Mac Bridge | The outbound socket, Mac apps and local MCP through it, `needs your Mac`; the phone sees Mac items through it | A cloud agent adds an Apple Reminder while the Mac is on, and says it will when it's off; the phone opens a Mac chat |
| **K6** · the cloud browser | Browser Run, the same `browser_*` tools, Live View hand-offs (Mac app and phone app), profiles | An agent checks an order on a site you signed in to from your phone |
| **K7** · Build in the cloud | Containers, clone from GitHub, branch, PR; Continue in cloud / here | A Build session started at the Mac finishes in the cloud and opens a PR |
| **Channels** (add-ons, any time after K1) | Telegram's approval buttons and `/pause`; WhatsApp (13 5.5); Slack; email | An agent other people write to on WhatsApp or Slack |
| **Later** | Computer use from the cloud (§4.4); a web app over the same gateway | |

K1 makes "agents can run in the cloud" true, K2 and K7 make "choose where a session runs" true, and K3 makes all of
it usable away from the Mac. Channels are independent of the rest.

## 11. Decisions (2026-11-19)

| ID | Decision |
|---|---|
| CT1 | **New agents start on this Mac**, even with a cloud connected. Cloud is a choice in the creation card and Keep it always on in the info panel (§3.3). *(As built, §13: a pill in the agent's header; the info panel is gone, 21 §9.)* |
| CT2 | **Connectors sign in separately for the cloud** (OAuth back to the Worker); nothing is copied from the Mac's Keychain (§4.1). |
| CT3 | **Build in the cloud needs a GitHub repo**: clone, branch, PR. Projects without one stay on the Mac (§4.3). |
| CT4 | **Computer use from the cloud waits** for a later phase, in either form (§4.4). |
| CT5 | **Order:** agents from the Mac app, chats in the cloud, then the phone app; then capabilities, the Mac Bridge, the cloud browser, Build (§10). |
| CT6 | **The phone app is iPhone only** (SwiftUI, shared with the Mac app); a web app is Later. Push needs an Apple developer account and its APNs key. |

## 12. Not verified

- Whether Browser Run keeps cookies across sessions, and its current paid limits (sources disagree).
- Containers' current instance sizes and rates (sources disagree); the Sandbox SDK 1.0's git API (it changed).
- Whether pi-mcp's client runs in workerd, or the Agents SDK's MCP client is needed.
- pi-coding-agent inside a container, driven from a Durable Object, with its events relayed.
- What resting saves on Durable Object billing (13's open item).
- How much of the Mac app's SwiftUI (transcript, composer, models) builds for iOS as is.

Sources (read 2026-11-19): [Browser Run changelog](https://developers.cloudflare.com/changelog/product/browser-run/),
[Live View](https://developers.cloudflare.com/browser-run/features/live-view/),
[Human in the loop](https://developers.cloudflare.com/browser-run/features/human-in-the-loop),
[Sandboxes changelog](https://developers.cloudflare.com/changelog/product/sandbox/) (desktop deprecated),
[Containers pricing](https://developers.cloudflare.com/containers/pricing/),
[Sandbox git workflows](https://developers.cloudflare.com/sandbox/guides/git-workflows/),
[Agents SDK MCP client](https://developers.cloudflare.com/agents/api-reference/mcp-client-api),
[Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/).

## 13. K1 as built (2026-11-19)

An agent made on the Mac goes up to your cloud and comes back, and its conversation shows in the Mac app while it's
there. Checked in workerd (Miniflare) with the real engine from source and the faux model; the app builds. **Not yet
on the account:** the Worker there predates K1 and needs a redeploy (`node scripts/deploy.ts`, which adds the
registry's migration `v1 → v2`).

**What you do**
- **Settings › This Mac & cloud › Cloud › Connect…** (changed the same evening, after the user's first try): one
  Cloudflare API token, made in the dashboard from the "Edit Cloudflare Workers" template (an Open Cloudflare button
  goes there). Piopio deploys its own Worker to that account (`cloud.setup`), makes the owner token itself (Keychain
  only, never shown), gives the Worker the Mac's OpenRouter key, makes the account's workers.dev name if it has none,
  and connects. With several accounts it asks which. Running it again on the same account updates the Worker in place:
  its agents stay. The card then shows whether it answers and the agents up there; **Update** uploads this version's
  Worker and the current OpenRouter key (`cloud.update`). Every deploy tells the Worker its version (`PIOPIO_VERSION`,
  which `/v1/health` answers), so the card shows it and Update is a button only when it isn't this Piopio's
  (`updateAvailable`, 2026-12-23), else an item of the ⋯ menu, where the address is too (Copy Address); **Disconnect** is refused while an agent or a
  conversation is there.
- **Advanced:** a Worker you deployed by hand connects by its address and owner token, as first built. Piopio can't
  update that one; **Set Up Again…** connects it with a token instead. One Piopio deployed has the same
  thing in its ⋯ menu, **Sign In to Cloudflare Again…**, for a sign-in that expired (2026-12-22): same account only,
  since another one would leave what's in this cloud behind. A new owner token is used once Cloudflare takes it three
  times in a row: it spreads over its machines for some seconds, and one yes can be followed by a no.
- **The agent's header: Keep it always on** (a pill beside ⋯), or **Always on** once it's up there, whose menu has
  Move to This Mac. A confirmation says what moves; without a cloud, it explains and opens Settings. The result says
  what moved and what didn't, in lines.
- **New agent › Runs on**: `This Mac` or `Cloud` once a cloud is connected. It's made on the Mac and sent up (CT1).
- **Badges:** a `cloud` glyph by the name in the sidebar, the Agents list and the agent's header, and "Cloud" in its
  line under the name.

**What moves, up**
- The definition and instructions, as data (`agents.deploy`; no Worker redeploy). A model the cloud can't reach (a
  subscription, a local server, an API-key provider other than OpenRouter) becomes the Worker's default, and the line
  says so; the Mac's copy of the definition is changed to match.
- Its **time automations** become the cloud definition's schedules (cron) and reminders (once). Ones that watch a
  folder, your email or a URL, and ones that are off, **stay on the Mac, off** (kept in its catalog entry) and come
  back with it.
- **Memory** from the built-in provider, every partition; the Mac's copy is wiped once the cloud has it. Another
  provider's memory doesn't move (the line says so).
- **Telegram:** the bot token goes up and the cloud sets its webhook; the Mac stops polling that bot. The owner's chat
  id is in the definition, so pairing carries over.

**What moves, back**
- `agents.export` (read only) → the Mac saves the definition (without schedules), memory and the bot token, turns
  the cloud's schedules and reminders into automations again (27's migration), and adds back what was parked. Then
  `agents.retire` stops the webhook, removes it from the registry and deletes its data there.
- **Its conversations come back into its chats** (changed 2026-12-14, after the user's round trip: a summary the agent
  wrote up there was only a file). `agents.export` carries each person's conversation (`conversations`,
  from `AgentCore.carryOut`); the Mac writes it into that person's conversation here (`carryIn`) between two notes:
  "Helper moved to your cloud. What follows happened there." (at the time it went up) and "Helper is back on this
  Mac." So the chat reads as one, and the agent reads what it said up there. What travels: the messages, tool calls
  and results, the agent's own messages and notes, other agents' messages. Not: system prompts, resets and
  compactions (remade here), what memory recalled, what it learned (its Undo was up there). pi's entries are written
  as `piopio.imported` (a write can't use `pi.*`); pictures become a line; spend is zeroed (counted up there); result
  cards keep no Undo. Runs up there (their dividers) don't come back yet.
- A Worker from before this sends no `conversations`: then each person's is saved as Markdown in the agent's folder
  (`cloud-conversations/`), as before; Settings › Cloud › Update gets the new one. If writing them here fails, they're
  saved in that folder as they came and the move's lines say so.

**How it's wired**
- **Worker:** `RegistryDO` (one object, `registry`) lists the agents; `GET /v1/agents` reads it (owner only). Since
  2026-12-16 it also serves outside agents' MCP for the Worker's agents (41 MS3, §6.3 there): `/mcp` and its OAuth
  sign-in while you have it on, its grants in the registry's SQLite, `/v1/outside/…` for the Mac (owner only).
  `AgentDO` answers `agents.deploy`, `agents.export`, `agents.retire` and `agents.conversations`. A retired object keeps
  only a marker and refuses everything until it's deployed again. A deploy without `schedules` keeps the ones the
  cloud has, so editing the definition on the Mac doesn't drop them.
- **Engine:** `CloudLink` (`packages/engine/src/cloud.ts`) with one socket **per cloud agent**, opened on use and
  reopened after a drop (the open conversations subscribe again and send a fresh snapshot). A cloud agent's catalog
  entry has `cloud`; `sessions.*` for it go to `CloudAgentView`, which keeps the cloud's snapshot in step. Runs,
  conversations, definition edits, Run now, pause, approvals and Undo are forwarded (the same methods, on its
  socket); the Inbox merges the cloud agents' own. Their status (paused, spend, Inbox count, next run) is read every
  minute and after anything you do to them, and an approval they ask for notifies once. The trace and memory views
  aren't forwarded yet.
- **Decided while building:** the gateway with one socket for everything (§8) waits for K3, where the phone needs it;
  for the Mac's engine, one socket per agent is simpler and enough.

**Added the same evening:** Run now, pause and resume, approvals, Undo, the Inbox, and spend against the budget for
cloud agents (`agents.runNow`, `pause`, `decide`, `undo`, `status`, `inbox.list`, `inbox.read` on the object).
Automations: Automations refuses a new one for a cloud agent (or turning one on, or changing its trigger) and says to
ask the agent, which keeps its own up there as schedules and reminders. Run now and pause are checked in workerd; an
approval is not (the test model can't call a tool), only that `agents.decide` reaches the object.

**Found on the account (2026-11-19, the user's first try):** the chat showed nothing and Run now did nothing.
- The Worker's OpenRouter key, set by the morning's deploy, had expired: every answer was a 401. One-step setup and
  Update send the Mac's current key, so the Worker's key no longer lives apart from the Mac's.
- The app kept listening to the agent's Mac copy after the move (its conversation model was made before), so the
  cloud's answers never showed. A move now drops the agent's open conversation models and they subscribe again.
- Run now's error was swallowed; it's said now, and Run now is off while the agent is working.
- The engine running in the background still had the code from before the evening's changes: after updating Piopio's
  engine, Restart it in Settings › This Mac & cloud.
- Back to the Mac and up again, the first message failed with "no such table: cf_agents_jobs" (2026-11-20). Retiring
  deletes the object's storage, the Agents SDK's own tables with it, and the SDK makes them once per instance. The
  object now restarts after retiring, so a later deploy lands in a fresh instance. `move.test.ts` sends a message after
  coming back up (it failed with the same error before the fix).
- Then messages went up and were answered, but no answer showed (2026-11-20). Two holes: after Restart in Settings, a
  chat left open on screen kept its subscription on the old engine connection (the app waited for its view to
  reappear); and Set Up Again closed the cloud sockets under the open cloud conversations. Now the app subscribes its
  open chats again once the engine is back, and open cloud conversations follow a new connection or setup
  (`engine-move.test.ts` connects again with a chat open).

**K1's gaps, closed 2026-12-12**
- **The chat draws what the Mac's does.** The engine's agent view moved to `@piopio/runtime`
  (`AgentConversationView`, with the steps grouping), and the AgentDO draws with it: an approval shows as a card in
  the chat until answered, what a tool changed shows as a result card whose Undo works, runs show as lines in the
  owner's conversation, learned facts as memory cards, and messages it sent on its own as its own. The cloud's copy
  of the timeline (`src/timeline/`) is gone. `conversation.test.ts` asks for an approval with the faux model, which
  can now call a tool (`/call <tool> <json>`), approves it, and undoes the change.
- **Its memory view.** `agents.memory` says `cloud` for a cloud agent; the engine sends `memory.list`, `add`,
  `forget`, `update`, `history` and `recall` for that provider to the agent's object, which answers for its own banks
  only, with the same code the engine uses (`memoryMethods` in `@piopio/runtime`). The app says "Kept in your cloud".
- **Attachments.** The Mac sends a message's files up inline; the object builds the message as the Mac does
  (`buildInput`, moved to `@piopio/runtime`): images as image blocks, files as tagged text, the names on the chat's
  chips. The same limits, refused before anything is sent.
- **Changes it makes itself.** The object keeps a revision of the definition and whose change it was. The agent's own
  (`set_up`, now offered up there too, and a Telegram pairing) bump it; `agents.status` reports it, and the Mac reads
  a newer one with `agents.definition` into the agent's folder, with its own history line ("In your cloud: Set itself
  up"). A Mac edit goes up first with the revision it's from, and is refused (CONFLICT) when the agent changed itself
  since: that change is read in and nothing of the edit is saved. Found on the way: editing a cloud agent on the Mac
  failed with "Unknown model" whenever its model was one only the cloud reaches; a cloud agent's models are now
  checked against the cloud (OpenRouter's, or the one it has).
- **The trace** stays a Mac thing: agents in the cloud don't consult other agents yet (no peers up there), so there is
  no trace to show.

**Still not in K1**
- Signing in to Cloudflare in a browser instead of pasting a token: Cloudflare had no OAuth for apps like Piopio
  (wrangler's login is its own client), so a token from a template was the simplest path. *(2026-12-13: Cloudflare
  opened self-managed OAuth clients on 2026-06-03; the sign-in is built, see the note in §3.3.)*
- Files kept in its folder (06 §14): the cloud agent reads what's attached to a message, but keeps no files.
- Other agents to consult (peers) up there, and with them the trace.

## 14. K2 as built (2026-12-13): chats in your Cloudflare account

**What you do:** with Cloudflare connected, a chat's menu in the sidebar has **Move to Your Cloud**
*(2026-12-22: **Continue in Your Cloud…**, with a sheet first: 55 §4.4)*; it then has a
`cloud` glyph and **Bring Back to This Mac**, as a chat on your own server does (33 §16). It keeps answering with the
Mac off. Build sessions stay on the Mac or go to a server: Cloudflare has no machine to run them (K7).

**Decided while building: no `ConversationDO` as §8 described it.** That design predated the Mac's chats being pi SDK
sessions (18 §15). A chat moves with the same pack the Mac makes for a server and the same relay (33 §16's
`sessions/remote.ts`), and in the Worker it is **`ChatDO`**: one Durable Object per chat, named by the chat's id
(`/v1/ws?agent=thr_…`), pi-durable through the Agents SDK's `PiHarness` like an agent, with no agent around it.
- **The history crosses as pi-ai's messages** (`@piopio/runtime`'s `timeline/pi-session.ts`): read from the pi session
  file's active branch, written as the conversation's first entries (`pi.user`, `pi.assistant`, `pi.tool-result`, in
  the commit that creates it), read back from all its entries and written as a pi session file when it comes back.
  Raw messages are kept on both sides, so a compaction on either loses nothing.
- **It's drawn with `ChatView`** (`@piopio/runtime`), the generic part of the agent's conversation view: history, live
  state, steps, usage.
- **What it answers:** subscribe, submit (attachments inline), abort, open, rename, list, delete, and the moves
  (`sessions.adopt`, `pack`, `retire`). Anything else the Mac relays (edit, regenerate, branches, the model) is
  refused with "Bring it back to the Mac for it". Its catalog changes go out on its own socket.
- **What it has:** the model, OpenRouter's (the chat's own when it's an OpenRouter one, else the Worker's default;
  the Mac keeps the chat's own and restores it when it comes back). No tools yet (K4 adds web search and fetch), and
  its prompt says so. **Its files stay on the Mac** (attachments, its folder): only the conversation goes up, so they're
  there again when it comes back. Moving refuses a chat that changed who runs it partway, and one over 18 MB of
  history.
- **The registry** lists the chats moved here (`putChat`, `removeChat`, `chats()`), for a reinstalled Mac or the phone
  (K3). The Mac's own entry for a chat up there follows it from that chat's socket while it's open, and reads it after
  each call it relays.
- **Update** in Settings › Cloud deploys the new object (migration `v3`) to a Worker deployed before it.

**Shows it works:** `packages/cloud/test/chat-move.test.ts` runs the Worker bundle in Miniflare and the Mac's engine:
a chat answers on the Mac, moves up (its file leaves the Mac), still shows its history, answers from the Worker
through the Mac, is renamed there and the Mac follows, refuses what it can't do, comes back with both halves and its
own model and answers on the Mac again, then moves up again and is deleted there (gone on both). A Build session's move
to Cloudflare is refused.

**Not verified:** on a real Cloudflare account (the Worker there needs Update first, the user's block), and with a
real model. The phone (K3) will list chats from the registry; nothing reads that list yet.

## 15. K4 as built (2026-12-13): the web, connected apps, and tools that say where they run

**Web search and fetch** for cloud agents and cloud chats: `web_search` through OpenRouter's web plugin with the
Worker's key, `web_fetch` with the Worker's own `fetch`, every redirect checked, local names and private addresses
refused. An agent's searches count toward its budget (kept per month in its object). The tools' portable part is now
`@piopio/runtime`'s (`tools/web.ts`, `tools/html.ts`): the Mac runs the same code, with its DNS check and a connection
pinned to the checked address on top.

**Connected apps for cloud agents** (§4.1). Settings › Cloud › **Apps for cloud agents** › Connect an App…: Google
Calendar, Gmail, Google Drive, Linear, Notion, Atlassian or Sentry.
- **Decided while building: the cloud's sign-in runs from the Mac, not back to the Worker.** CT2's rule holds (a
  sign-in of the cloud's own; nothing copied from the Mac's Keychain), but OAuth "back to the Worker" can't work for
  Google: Piopio's Google client is a desktop one, which accepts only loopback redirects, and every Worker has its own
  address. So the Mac runs a **new** sign-in in the browser, as for any app (`connectors.connect` with `forCloud`), and
  sends its tokens, the app's tool list and the client settings straight to the Worker (`POST /v1/connectors`, owner
  only); nothing of it is kept on the Mac. It's a separate grant: disconnecting one side leaves the other. One path for
  every OAuth app, those with dynamic registration too.
- **In the cloud an app is an MCP server**, so Google Calendar connects to Calendar's own MCP server
  (`googleCalendarForCloud`, the same Google client and scopes); the Mac's REST calendar tools stay the Mac's. GitHub
  (a token on the Mac) and Outlook (Microsoft Graph) don't connect to the cloud yet.
- **The Worker** keeps each app in its registry (the record agents read, and its OAuth state apart). Every cloud agent
  gets the apps' tools (`@piopio/runtime`'s `remoteMcpExtension`: pi-mcp's client over Streamable HTTP, which bundles
  and runs in workerd), named as on the Mac (`calendar_list_events`). pi-mcp refreshes an expired token there and the
  new one is kept in the registry. Agents read the list again before a turn when it changed.
- **The rules stay the same:** what a tool does is judged by `accessOf`, now the runtime's (the Mac uses the same);
  reading runs, writing, sending and deleting ask the owner through the agent's own approvals, which reach the Mac as
  any cloud agent's approval card.
- **Chats in the cloud** get the web, not apps: a chat has no approvals to ask with.

**Tools say where they run** (§8): `engine.hello`'s capabilities have `tools`, the groups a host serves (`web`,
`apps`, `browser`, `files`, `mac-apps`, `computer`): the Mac all of them, a server the web, its apps and a browser when
it has Chromium, the Worker's agents `web` and `apps`, its chats `web`. A cloud agent's prompt says what it has there
and that the Mac's files, browser and apps need the Mac, so it says so instead of trying.

**Shows it works:** `packages/cloud/test/web.test.ts` (a search, a page read, a private address refused without being
requested, the Worker's outgoing requests answered by Miniflare); `packages/cloud/test/apps.test.ts` (an app sent to
the Worker: listed without its tokens, a cloud agent reads it after the Worker refreshed its expired token, a change
waits for approval and then runs, removed); `packages/engine/test/connectors-cloud.test.ts` (Google Calendar connected
for the cloud against a fake Google: its own sign-in, its tools judged, the client and tokens sent away, nothing kept on
the Mac).

**Not verified:** with real Google, Notion or Linear servers (whether each accepts a cloud refresh with the Mac's
loopback client; Google's should), and on the account (the Worker needs Update). Connector settings made on the Mac
(a tool turned off, "don't ask") don't reach the cloud yet: there every change asks.

## 16. K5 as built (2026-12-13): the Mac Bridge

**What happens:** with Cloudflare connected, the Mac's engine keeps one outbound WebSocket to the Worker
(`/v1/bridge`, the owner's token; no port opens on the Mac). A cloud agent's Apple-app tools (Calendar, Reminders,
Notes, Mail, Shortcuts) go through it as the same `app.tool` calls the Mac's own agents make, and the Mac app answers.
Settings › Cloud says `This Mac · reachable from the cloud` (or that it isn't).
- **The Worker** keeps the socket in its registry (hibernatable, pings answered without waking the object; a newer
  connection replaces an older one). A cloud agent's `appTool` asks the registry, which sends the call and waits for the
  answer (two minutes at most: an app can ask the owner first on the Mac).
- **The grants are the Mac's** (`Engine.answerBridge`): a call is answered only for one of this Mac's own cloud agents,
  with the Apple apps that agent has on in the Mac's copy of its definition, whatever the call says.
- **When the Mac is away** (asleep, off, Piopio closed), the call comes back at once: the tool says the owner's Mac
  isn't reachable, and the agent's prompt tells it to say it'll do it when the Mac is back, or to set a reminder to try
  again. Nothing is queued.
- The engine (`bridge.ts`) reconnects with backoff and follows connecting and disconnecting the cloud.

**Shows it works:** `packages/cloud/test/bridge.test.ts`: the Worker in Miniflare and the Mac's engine; a cloud agent
adds an Apple Reminder through the bridge (the test client answers as the Mac app, and gets the agent's grants as the
Mac has them), then with the bridge down its call says at once that the Mac isn't reachable and nothing reaches the
Mac app, and the bridge comes back.

**Not in K5 yet:** local MCP servers and granted files through the bridge, a parked step that runs by itself when the
Mac is back (§5's "runs on reconnect"), asking a Mac agent from the cloud, and the phone's requests for Mac
conversations (they need the phone app, K3). Your own server has the same bridge since 2026-12-13 (33 §17).

## 17. K6 as built (2026-12-13): the cloud browser

**The spike's answer:** a Worker reaches Browser Run through its binding's own endpoint: `fetch` on
`/v1/devtools/browser` with an Upgrade header returns a WebSocket that speaks the plain DevTools protocol (the session
id in `cf-browser-session-id`, deleted with a `DELETE` when done; `keep_alive` up to ten minutes). That's what the
Agents SDK's `connectBrowser` does underneath; Piopio doesn't import `agents/browser` itself, because that entry brings
`@cloudflare/codemode`.

**One browser for a server and the cloud:** the browser PS3 built for a Piopio Server moved to `@piopio/runtime`
(`tools/cdp-browser.ts`: `CdpBrowser`, and `cdpOverSocket`, a DevTools client over any standard WebSocket). A server
gives it the Chromium it starts (Node's own WebSocket); the Worker gives it a Browser Run session
(`packages/cloud/src/browser.ts`). The browser tools' definitions, their per-site rule and the agents' extension moved
there too (`tools/browser.ts`), so the Mac, a server and the Worker run one set; the Mac keeps its sites file, its
address check with DNS, and the Build and chat extension.

**What a cloud agent gets:** when its Setup has the browser on, the same `browser_*` tools as on the Mac, on Browser
Run: the page map, reading, acting by ref, screenshots, its own tabs. Acting on a site its Setup doesn't allow asks the
owner like its other approvals (the card reaches the Mac), and the call parks until they answer. Addresses are checked
before opening (http(s), nothing local or private). Its prompt says the browser is in the cloud and has none of the
owner's sign-ins. `engine.hello` lists `browser` when the Worker has the binding; the deploy uploads it
(`"browser": { "binding": "BROWSER" }`).

**Shows it works:** `packages/cloud/test/browser.test.ts`: the Worker in Miniflare drives a real local Chrome (in
place of Browser Run, `PIOPIO_TEST_CDP_URL`) through the same code: a cloud agent opens a page at a public-looking name,
clicks a button by its ref, reads the result, and a local address is refused before opening.

**Not in K6 yet:** a browser for cloud chats. Sign-ins kept across sessions (each agent's cookies in its storage)
since 2026-12-13 (33 §20). Live View (watching and
taking over the cloud browser from the Mac) is built since 2026-12-13, the same for the Worker and a server (33 §19);
from the phone it waits for K3.

**Not verified:** Browser Run on the account (whether the "Edit Cloudflare Workers" token may create the browser
binding, so Update could be refused for it), its limits on the plan, and real sites.

## 18. K7 spike (2026-12-13): Build in Cloudflare containers

**What Cloudflare offers now** (Containers, rebuilt September 2026; read 2026-12-13):
- A Durable Object with the **`durable_object` scheduling policy** starts its own container at runtime:
  `ctx.container.start({ image: "cloudflare/debian-trixie", instance: "standard-2", entrypoint, env, enableInternet })`.
  `cloudflare/debian-trixie` is a **managed image** (Debian Trixie slim, Node 24), already on Cloudflare's hosts, so
  **nothing is built and no Docker is needed to deploy** with it. A custom image must be in Cloudflare's own registry.
- **Commands without the Sandbox SDK:** `ctx.container.exec(["sh", "-c", …])` with cwd, env, stdin and output;
  `getTcpPort(port).fetch(request)` reaches a server inside (WebSocket upgrades likely pass, not confirmed).
- **The disk is fresh after a container sleeps.** `snapshotContainer()` saves its writable filesystem (not memory or
  processes; 20 GB at most; kept 30 days from the last restore) and `start({ containerSnapshot })` brings it back.
  `setInactivityTimeout()` keeps one awake for up to six hours.
- **Sizes:** standard-2 is 1 vCPU, 6 GiB, 12 GB of disk; billed for memory and disk while awake, CPU when used.
  **Workers Paid only.**

**What blocks building it here:**
- **Nothing can be tested on this Mac:** running a container locally (wrangler dev, Miniflare) needs Docker, and there
  is none. Every other cloud phase was proven against the real Worker in Miniflare; K7 can't be.
- **The Mac's one-token deploy can't set it up as it is:** wrangler creates the *containers application* in a step after
  the Worker goes live, through an API the docs don't name, and whether the "Edit Cloudflare Workers" token may do it is
  unknown. The Mac uploads the Worker with the script API alone.
- **Workers Paid** becomes a requirement for Build in the cloud (agents and chats stay on the free plan).

**The shape it would take (option A):** not 30 §8's `SessionDO` relaying pi-coding-agent, but **a Piopio Server inside
a container**: a Durable Object per Build session starts the managed image with an entrypoint that fetches Piopio's
server bundle (from the release) and runs it, forwards the Mac's socket to it, and snapshots its disk when the session
goes idle (the worktree and the conversation survive a sleep). On the Mac it's PS3's relay as it is: Build moves by
git, its calls go there, the pull request is opened from there. Almost no new Build code; new are the container object,
its snapshot cycle, and the deploy step.

**Option B: Build in the cloud stays a server's.** It works today (33 §16, PS3), tested end to end, for a few euros a
month (Rent one) or on a machine you have, with a disk that persists. Cloudflare-only users keep agents, chats, apps,
the web, the browser and the Mac Bridge in their account; Build in a container waits until it can be tested and
deployed: Docker here (or wrangler run by the owner), Workers Paid on the account, and the containers application's
API known.

**Recommendation: B now, A when those are there.** A written blind would be the only part of Piopio's cloud never run.

### 18.1 K7 as built (2026-12-13): your build machine in Cloudflare

With Docker on the Mac (OrbStack) the spike's blocker went away, so option A was built and tested.

**What you do:** with Cloudflare connected, a Build session's menu has **Move to Your Cloud** (as a chat's); Settings ›
Cloud has **GitHub on your build machine** (Sign In…, by device code; nothing is copied from the Mac).

**How:** `BoxDO`, one object named "box" with a container (`"containers": [{ "class_name": "BoxDO",
"scheduling_policy": "durable_object" }]`), is a **Piopio Server in a container**:
- It starts Cloudflare's managed image (`cloudflare/debian-trixie`, standard-2, internet on) and installs, through
  `exec` with the bundle on stdin, the **server bundle the Mac uploaded** (`POST /v1/box/bundle`, once per version, kept
  in the object's storage) and git; the server runs with the Worker's own owner token (`PIOPIO_OWNER_TOKEN`), so nobody
  pairs.
- The Mac warms it first (`POST /v1/box/start`: a first start takes about a minute), gives it the model key, and its
  socket (`/v1/ws?agent=_box`) goes **straight through to the server** (`getTcpPort().fetch`). From there it's PS3 as it
  is (33 §16): `CloudLink.serverCall` goes to the box when the cloud is a Worker, so Build moves by git, relayed calls,
  git status, pull requests and the server's GitHub sign-in work unchanged.
- **Snapshots** keep what a sleep would take away: after installing, then every half hour while it runs; the next start
  restores the newest one of this version. It sleeps after half an hour idle.

**Shows it works:** `packages/cloud/test/box.test.ts`, with nothing faked but the models: the Worker in Miniflare,
Miniflare running the box's container on this Mac's Docker (the managed image pinned to `node:24.20.0-trixie-slim`), the
real server bundle and the Mac's engine, and "GitHub" as git's own daemon in a container beside it. A worktree Build
session moves up (the box installs Piopio and git, clones the project, takes the session), the Mac reads git status
from the box with a file written there, and it comes back to a worktree with the work done in the cloud.

**What needs the owner:** Workers Paid on the account, and **one `wrangler deploy` with containers** (docs/setup.md):
the Mac's one-token deploy uploads the Worker and the box's object but can't create the containers application, so
until then the box says it has no build machine. Not verified on the account: the containers application, snapshots'
cost, and how long a real first start takes.

