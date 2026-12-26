# 55 · Move to the cloud: one step, everything that can go, and plain words for what can't

Status: draft 2026-12-14, from a question by the user; the decisions in §3 are proposed, none confirmed; not built,
except §4.4 (one conversation at a time), built 2026-12-22 on the user's go-ahead.
It builds on 30 (the cloud target, K1–K7 as built), 33 (Piopio Server, PS0–PS3 as built), 31 (coding agents), 10
(providers and sign-ins), 12 (connectors) and 48 (computer use in the cloud). It changes none of their decisions
except where §3 says so.

**The user's ask (2026-12-14, in Spanish):** moving from the Mac to the cloud, Cloudflare or a machine of my own,
should be as simple as possible. If I have plans like Codex or Claude Code, they move with it and keep running. If I
have connectors, I keep using them. What won't work there (Mac apps on a Linux server) must be clear. Web search,
computer use and the rest should be there in every case.

**The idea in one line:** one **Move to your cloud…** that takes a whole selection (or everything) at once, lists
every part under four words (*goes*, *set it up*, *through your Mac*, *stays here*), sets up what's missing in one
pass (model keys, plans, apps), moves in the background, and ends with the same list as it turned out; with the
same pieces underneath, a server gets your plans and coding agents, every place gets web search, and the Mac's own
apps are named as the Mac's.

## 1. Why

- **Moving is per thing.** Each agent has Keep it always on with its review (`agents.moveReview`); each chat and Build
  session has Move to Your Cloud in its menu, with a one-line refusal when it can't go (`cannotMove`). Someone with ten
  agents and a dozen sessions makes ten reviews and a dozen moves, and connects each app as a review finds it missing.
- **Only one model key goes up.** `cloud.ts` sends `SECRET_OPENROUTER` and nothing else, to a Worker, a server and the
  build machine. An agent on Anthropic, OpenAI or a local model goes up on the cloud's default and says so
  (`cloudModel`). The keys are already in the Keychain (`provider.<id>.credential`, `credentials.ts`).
- **Plans stay on the Mac.** ChatGPT, Claude Pro/Max and the other pi sign-ins never reach the cloud. A chat or Build
  session that ever ran in Claude Code, Codex or Antigravity CLI is refused ("Part of this … ran in a coding agent on
  this Mac, so it stays here"), the server image has none of their CLIs, and 33 PS7 left both waiting on the plans'
  terms.
- **Web search is OpenRouter's.** `@piopio/runtime`'s `tools/web.ts` searches through OpenRouter's web plugin with
  OpenRouter's key, on the Mac and in both clouds. Without that key there's no search anywhere (CQ3's "optional
  dedicated key" was never built).
- **Connectors move one by one, and not all.** Google Calendar, Gmail, Drive, Linear, Notion, Atlassian and Sentry
  connect for the cloud with a sign-in of the cloud's own (30 K4); GitHub and Outlook don't; settings made on the Mac
  ("don't ask", a tool turned off) don't follow, so in the cloud every change asks; a local MCP server must be added
  again on the server (33 §16.1).
- **What can't go is said, but in many places.** The four statuses exist for agents only (`ready`, `setup`, `mac`,
  `limited`). Chats and Build sessions have a sentence. Computer use, Apple apps and the Mac's files have no single
  place that says "these are your Mac's".

## 2. What exists (2026-12-14)

| Part | Cloudflare | Your server | Where it's decided or built |
|---|---|---|---|
| Agents | Move, with a review | Move, with a review | 30 §3.2, 33 PS0 |
| Chats | Move (`ChatDO`) | Move | 30 K2, 33 PS3 |
| Build sessions | Move, once `wrangler deploy` made the containers app, on Workers Paid | Move, by git | 30 K7, 33 PS3 |
| Model keys | OpenRouter's only | OpenRouter's only | `cloud.ts` (`server.secrets`) |
| Plans (pi sign-ins) | No | No | 33 PS7 |
| Coding agents | No | No | 31 CA9, `cannotMove` |
| Web search and fetch | Yes, OpenRouter | Yes, OpenRouter | 30 K4 |
| Remote apps (OAuth) | Seven, a sign-in of the cloud's own | Its own sign-ins | 30 K4 |
| GitHub | Build machine, device code | Device code | 30 K7, 33 PS3 |
| Local MCP servers | No | Added on the server | 33 §16.1 |
| Browser | Agents (Browser Run), not chats | Chromium, every conversation | 30 K6, 33 §16.1 |
| Sign-ins in the browser | Live View, kept as cookies | The same | 33 §19–§20 |
| Apple apps | Through the Mac Bridge | Through the Mac Bridge | 30 K5, 33 §17 |
| Computer use | No (48 CU: browser only) | Not built (48 U5, U6) | 48 §6 |
| Automations at a time | Go | Go | 30 §3.2 |
| Automations that watch a folder, email or URL | Stay, off | Stay, off | `sortAutomations` |
| Telegram / WhatsApp | Goes / stays | Goes / stays | 30 §3.2 |
| Bring everything back | Not built | Not built | 30 §9, 33 §4.1 |

## 3. Decisions (proposed 2026-12-14)

| ID | Question | Proposed |
|---|---|---|
| MV1 | One move or one per thing? | **One move for a selection or everything** (`cloud.movePlan`, `cloud.move`), as a cloud operation (30 §3.3's `CloudOperations`). The per-thing menus stay and open the same sheet with one thing in it |
| MV2 | How is each part described? | **Four statuses for every kind**, the agents' today: *goes*, *set it up* (with the button that does it), *through your Mac* (works while the Mac is on), *stays here* (with why). Chats and Build sessions get them too; `cannotMove` becomes a list of checks |
| MV3 | Model keys | **Every API-key provider the Mac has goes up**, at setup, on Update and after a restore, as OpenRouter's does now. Not subscriptions' tokens (MV4) |
| MV4 | Plans (pi's ChatGPT, Claude Pro/Max, Copilot, Grok sign-ins) | **On a server, signed in there**, by pi's own flow relayed to the Mac (a link and a code, or a URL that comes back), never by copying the Mac's tokens. **Not on Cloudflare** (a Worker runs no CLI and keeps no OAuth client of pi's). Each plan only after MV0 says its terms allow it |
| MV5 | Coding agents (Claude Code, Codex, Antigravity CLI) | **On a server**: their CLIs installed there by Piopio, signed in there (device code), conversations that used one may move. **Not on Cloudflare.** Agents and automations on a coding agent stay a separate decision (31 CA9) |
| MV6 | A coding agent's conversation when it moves | **It continues from a summary** (31 CA7's way), the transcript kept whole in Piopio. The agent's own session files don't move in this spec |
| MV7 | Web search everywhere | **A search with several backends**, used in this order: the conversation's own provider's search when it has one (Anthropic, OpenAI), OpenRouter's web plugin, then a search key (Brave, Tavily or Exa) you add once. Each place gets the keys it needs with MV3. Coding agents keep their own search |
| MV8 | Connectors | **Connect what's missing in one pass** from the move's sheet; GitHub and Outlook for the cloud; the Mac's per-tool settings follow; a local MCP server is offered on the server with its command and asks for its secrets |
| MV9 | Mac-only parts | **Named, once, in the same words everywhere** (§9): the sheet, the agent's prompt, Settings › Cloud. A parked step runs by itself when the Mac is back |
| MV10 | Computer use | **As 48 decided**: your Mac through the bridge first (U5), a Linux desktop of its own on the server next (U6), Cloudflare browser-only. This spec adds only the words (§9) and the check in the move |
| MV11 | Bring everything back | **Built here**, as the reverse of MV1 (30 §9's target): one sheet, the same statuses, before Disconnect or Remove |
| MV12 | Where "move everything" points by default | **Your server** when there is one; Cloudflare's sheet says first what it can't host (plans, coding agents, local MCP, computer use) |

## 4. What you see

### 4.1 One move

- **Where:** Settings › Cloud › **Move to your cloud…**, the sidebar's multiple selection (⇧/⌘-click agents, chats and
  sessions, then **Move to Your Cloud…**), and every thing's own menu as today (a sheet with one thing).
- **The sheet** groups the selection by status, not by thing, so the eye goes to what needs doing:
  - **Goes (14)** collapsed, expandable: "Research agent · its memory, 3 automations, Telegram".
  - **Set it up (3)**, each with its button: "Your Anthropic key isn't in your cloud yet · **Send it**", "Notion isn't
    connected for your cloud · **Connect**", "Codex isn't signed in on your server · **Sign In**". **Set up all**
    runs them in a row (keys go at once; each sign-in opens its page in turn).
  - **Through your Mac (2):** "Calendar and Reminders for Home agent: while this Mac is on. When it's off, it says so
    and tries again when the Mac is back."
  - **Stays here (2), with why:** "Quick question (temporary chat)", "Mail watcher's automation watches your email on
    this Mac".
- **The footer** says what it costs and where it runs ("Your server · hel1 · 4 GB · included") and **Move 17**. A
    "stays here" part never blocks the rest: what can go goes.
- **While it moves:** a cloud operation (30 §3.3) with one step per thing; **Continue in Background**; Settings › Cloud
  shows it. A thing that's answering waits for its turn to end, as today.
- **At the end:** the same sheet, read-only, as it turned out, with **Open** beside each thing that moved.

### 4.2 Bring everything back

Settings › Cloud › **Bring everything back…**, and offered first by Disconnect and Remove. The same sheet in reverse:
what comes back, what was set up only up there and stays there unless removed (a server's sign-ins, its local MCP
servers), what was done there (pushed branches, sent messages). Remove deletes the machine only after it's empty or
you say so.

### 4.3 The location chip and the toolbar

The chip (18 CF7) keeps `This Mac` / `Cloud`. Its menu adds one line under Cloud from the plan for this conversation:
"Your server · Claude Code there · no computer use". A conversation already in the cloud says in its toolbar subtitle
what it lacks there, once ("runs on your server · your Mac's apps while it's on").

### 4.4 Continue in Your Cloud, one conversation (built 2026-12-22)

From a comparison with Claude's "Continue in cloud", which refuses uncommitted work, starts a new session from a
summary and archives the local one. Piopio keeps the same conversation, whole, with its uncommitted work, and brings
it back; what it lacked was saying what goes, and going on by itself.

- **Where:** **Continue in Your Cloud…** (**Continue on Your Server…** with a server) in the sidebar's menu and the
  conversation's ··· menu, and since 2026-12-26 in the Inspector's "Runs on" menu. With no cloud it's still there, and opens Settings › Cloud.
- **The sheet** (`CloudMove.swift`, `sessions.moveReview`): what goes and what doesn't, in agents' statuses; for a
  Build session the repository, who can read it, the branch, the uncommitted files, and the ones that stay. Nothing is
  pushed until you say so.
- **What should it do next?** Optional, sent to it once it's there, so it works with the Mac off.
- **Move When It Finishes:** while it answers, the move waits (`whenIdle`, `SessionSummary.move`), with a strip in the
  conversation and Don't Move. If the answer is cut, the move fails or Piopio stops, it stays here and the strip says
  why, with the message that wasn't sent.
- **Secrets stay off GitHub.** Changed files whose *name* says they hold secrets (`looksSecret`: `.env`, keys,
  `.tfvars`… and not `.env.example`) are left out of the pushed commit, both ways. Going up they stay on the Mac (kept
  in `<data>/kept/<session>` when the worktree goes to the Trash, put back when it returns); coming back they travel in
  the pack, straight to the Mac, and one that differs from the Mac's lands beside it as `<name>.from-cloud`. One
  already in a commit GitHub doesn't have refuses the move (`SECRETS`) until you agree to that file. A secret inside an
  ordinary file isn't found.
- **Its model:** one the cloud doesn't have gives way to the cloud's there, and comes back with it unless you chose
  another there.
- **Not here yet:** conversations a coding agent ran (MV5, MV6), one move for several (MV1), and Set it up buttons in
  this sheet. A server older than this pushes as before when a session comes back: Update it first.

**Shows it works:** `remote-build.test.ts` (what's pushed and kept) and `server.test.ts`, "Continue in Your Cloud…",
both engines real, against bare repositories. Tried on 2026-12-22 with the server's image
in a container on the same Mac, a private GitHub repository and the scripted model, over the Engine Protocol: refused
with nothing pushed until the server was signed in to GitHub; then up in 4 s, with the next message answered there and
no `.env` on GitHub or on the server; and back in 3 s, with the server's `.env` files brought straight here and this
Mac's own kept (the server's beside it as `.env.from-cloud`). Then with the app's own buttons and a
real model (Claude Haiku 5.5 by OpenRouter), the same day and the same kind of server: pairing, its GitHub sign-in, the
sheet, the move with its next message, and Bring Back all worked, from a session in the project's own folder (its work
went to a `piopio/…` branch, and the folder stayed as it was).

**Found then, and fixed the same day:**

- A conversation that was open while it moved, either way, kept showing what it had before: its runtime was closed and
  nothing told its subscribers. A move now ends as a change of runner does (`followMove` in `sessions.ts`, by
  `onRuntimeReplaced`), so the app and the phone go on with it where it is.
- The inspector's "Runs on" always said This Mac. It says Your server or Your cloud when it's there.
- A server's address typed with a port was warned against. The command now publishes that port (443 without one).

Not tried yet: a server on another machine, and the Cloudflare Worker.

## 5. Models and plans

### 5.1 API keys

- The move's plan lists the providers the selection uses. A key the cloud doesn't have is a *set it up* line; **Send
  it** sends that one; **Set up all** sends every one the selection needs. Settings › Cloud › Models lists what the
  cloud has, with **Send every key** and **Remove** each.
- The Mac reads `provider.<id>.credential` for credentials of type `api_key` only and sends them with `server.secrets`
  (a server, the build machine) or as Worker secrets through the deploy's script API (`PROVIDER_<ID>_KEY`, Cloudflare).
  Update and Restore send them again, as OpenRouter's today, so they never drift.
- `engine.hello`'s `capabilities.models` then lists every provider the cloud has; `cloudModel` keeps an agent's model
  when its provider is there, and falls back only for subscriptions it can't have (MV4) or local models.
- **Local models** (Ollama, LM Studio, a custom endpoint on `localhost`) are *stays here* on Cloudflare, and on a
  server unless the endpoint is reachable from it: the plan says "your model runs on this Mac; there it uses <model>".

### 5.2 Plans on a server

- **Sign in there, never copy.** Settings › Cloud › Models › **Sign in on your server** for each pi subscription.
  The Mac calls `providers.login` with `on: "server"` (as `mcp.*` do, 33 §16.1); the server runs pi's own flow and
  its `auth_url` / `device_code` / `progress` notifications reach the Mac's sign-in sheet (10 §10), which opens the
  link here. A flow whose redirect is a loopback on the server (pi's for some providers) is relayed: the Mac opens the
  page and forwards the redirect's code (`providers.loginCode`), as the Mac's sheet already takes a pasted code.
- The server keeps the tokens in its own store (33 §6.1); its backups have them, encrypted on the Mac.
- **Each plan behind MV0's check.** Until a plan's terms are checked, its row says "Not offered on a server yet:
  <provider>'s terms for use outside its own apps aren't checked" and the plan falls back to an API key.

### 5.3 Coding agents on a server

- **Installed by Piopio:** the image (or, for a server set up over SSH, the first sign-in) installs `claude`
  (`@anthropic-ai/claude-code`), `codex` (`@openai/codex`) and `agy` (Google's installer) into the data volume
  (`/data/tools/bin`), so Update doesn't lose them and the image stays small. `coding-agents.ts`'s search path adds it.
- **Signed in there:** Settings › Cloud › **Coding agents on your server**, one row per agent with its version, plan and
  **Sign In**: Codex by `codex login --device-auth` (its documented way for a remote machine; a personal account
  turns device code on in ChatGPT's security settings, and the row says so when it fails that way); Claude Code by
  its own login relayed like 5.2 (or `claude setup-token`, to check); Antigravity by `agy acp --login`.
- **Moving a conversation that used one:** `cannotMove` stops refusing it for a server. The conversation goes as
  today's pack, and its next turn on that agent starts from a summary (MV6, 31 CA7's line: "Now running in Claude
  Code on your server · it starts from a summary of the 14 messages above"). On Cloudflare it stays *stays here*.
- **Guards:** 31 CA13 holds (the agent's own sandbox on), plus the container. Project trust (31 CA13) is the
  server's: a repository cloned there is untrusted until you trust it there.
- **Billing:** CA6 holds: a plan shows as the plan, a key as spending.

## 6. Web search everywhere

- **One `web_search`, several backends** in `@piopio/runtime`'s `tools/web.ts`, picked per call in this order:
  1. **The provider's own search** when the conversation's provider has a server-side search tool and pi-ai passes it
     through (Anthropic's web search tool, OpenAI's): no extra key, billed by that provider. *To check:* 48 §2.2 found
     provider-native tools blocked by pi-ai and OpenRouter for computer use; search may be the same.
  2. **OpenRouter's web plugin**, as today, when an OpenRouter key is there.
  3. **A search key**: Settings › Models › Web search › Brave, Tavily or Exa, one key (CQ3's "optional dedicated key").
- The Mac and both clouds run the same code; each place has the keys MV3 gave it. `engine.hello` reports `web` only
  when one backend is usable, and which (`search: "provider" | "openrouter" | "brave" | …`), so the plan can say "Web
  search: through Brave in your cloud".
- A conversation on a coding agent keeps that agent's own search (31 CA12).
- With none of them, the plan's line is *set it up*: "No web search there: add an OpenRouter or search key".

## 7. Connectors

- **In the move:** each app the selection uses and the cloud lacks is a *set it up* line with **Connect** (30 K4's
  flow, `forCloud`); **Set up all** opens them in turn. For a server it's the server's own sign-in (33 §6.1), the same
  sheet.
- **GitHub for the cloud:** agents and chats get GitHub's tools there with the server's or the build machine's device
  code sign-in (it exists for Build), not a token copied from the Mac.
- **Outlook for the cloud:** Microsoft's MCP server if there is one for Outlook, else Graph's REST tools in
  `@piopio/runtime`; a sign-in of the cloud's own. *To check:* whether Piopio's Microsoft client accepts it.
- **The Mac's settings follow:** a tool turned off and "don't ask" marks go with the app's record (`POST
  /v1/connectors`, a `settings` field), and changes on the Mac are sent again. 12 §4's rule stays: writing asks
  unless you said otherwise, here or there.
- **Local MCP servers on a server:** the plan lists each one a moving conversation uses as *set it up*: "<name> runs on
  this Mac · **Add it to your server**", which copies its command and arguments (never its environment's secrets: the
  sheet asks for each one) into the server's `pi-agent/mcp.json` and probes it there (33 §16.1). One that runs a Mac
  binary or reads Mac paths is *through your Mac* instead, by the bridge (§8). On Cloudflare a local server is
  *through your Mac* or *stays here*.

## 8. Through your Mac

What the Mac Bridge (30 K5, 33 §17) still lacks, built here:
- **Parked steps run when the Mac is back.** A call that found the Mac away is kept (the tool, its arguments, the
  grant it was checked against) and runs when the bridge reconnects, once, with the agent told the result; the plan
  says "it waits for your Mac". A parked step older than a day asks first. Today the call fails at once and nothing
  is queued.
- **Local MCP servers through the bridge**, for ones that can't run on the server (a Mac binary, a Mac path): the same
  `app.tool` reverse request, answered by the Mac's engine.
- **Granted files on the Mac**: a folder you grant to a cloud agent (Setup › What it can use › Files on this Mac),
  read and written through the bridge, while the Mac is on.
- **Computer use on your Mac** is 48's U5 on this same path; this spec adds the plan's line and the words.

## 9. What never works there, in the same words everywhere

One table in `@piopio/runtime` (`place/limits.ts`) gives the plan, the agent's prompt (`placeExtension`) and Settings
› Cloud the same sentences. The plan shows each one only when the selection uses it.

| Part | Cloudflare | Your server (Linux) | Words |
|---|---|---|---|
| Mac apps (Calendar, Reminders, Notes, Mail, Shortcuts) | Through your Mac | Through your Mac | "Your Mac's apps work while your Mac is on. When it's off, it waits for it." |
| Computer use on Mac apps | Through your Mac (U5) | Through your Mac (U5) | "Using your Mac's apps works while your Mac is on and unlocked, as it does here." |
| Mac apps with the Mac off | Never | Never | "Mac apps don't run on Linux. To use them with this Mac off, make a Mac mini your server." |
| A computer of its own (Linux desktop) | Never (48) | Later (U6) | "A desktop of its own runs Linux apps, not Mac apps." |
| Plans and coding agents | Never | Yes, signed in there | "Cloudflare can't run Claude Code, Codex or your plans. A server can." |
| Local MCP servers | Through your Mac | On the server, or through your Mac | "<name> runs on this Mac…" (§7) |
| Local models | Never | When reachable | "Your model runs on this Mac; there it uses <model>." |
| The Mac's browser sign-ins | Never | Never | "The browser there starts signed out. Sign it in once with Watch." |
| Automations that watch a folder, email or URL on the Mac | Stay, off | Stay, off | "Watches <what> on this Mac, so it stays here until <agent> comes back." |
| WhatsApp | Stays | Stays | as today |

On a **Mac mini as a server** (33 E, PS2's native install), the first three rows become "goes": Apple apps and
computer use run there (48 Q3: unattended only on a Mac marked as a server).

## 10. Under the hood

- **`cloud.movePlan { refs[] | all, to }` → `MovePlan`:** per thing, `MoveCheck[]` (status, text, an optional action:
  `sendKey <provider>`, `connect <connector>`, `signIn <provider|agent>`, `addMcp <name>`). Agents' checks are
  `moveReview`'s; chats' and Build sessions' come from `cannotMove` split into checks (`sessions/remote.ts`), plus
  model, plan, coding agent, search, apps and local MCP. The Mac reads the cloud's `engine.hello` once per plan.
- **`cloud.move { refs[], to }`:** a `CloudOperations` kind `move` with one step per thing, in an order that keeps
  references working (agents before the chats that `@` them); each step is today's move (`moveUp`,
  `moveToServer`, Build by git). A step that fails leaves the thing where it was and the rest goes on.
- **`cloud.setUp { action }`** runs one *set it up* action; **Set up all** is the app calling it in a row.
- **Keys:** `server.secrets` takes credentials as `{ provider, credential }` too; the Worker deploy writes
  `PROVIDER_<ID>_KEY` bindings and the Worker's model layer reads them.
- **`providers.login` / `providers.status` with `on: "server"`,** relayed as `mcp.*` are; `codingAgents.status` /
  `install` / `login` the same.
- **Capabilities:** `engine.hello` adds `providers` (ids with `api_key` or `oauth`), `codingAgents` (installed and
  signed in), `search` (the backend) and `localMcp`.
- **Places' limits** (§9) are data in `@piopio/runtime`, so the Mac, a server and the Worker say the same.

## 11. Phases

| Phase | What | Shows it works |
|---|---|---|
| **MV-0** · terms | Read each plan's current terms for use on your own server and through Piopio (Anthropic's Claude Code and Agent SDK pages, OpenAI's Codex auth page, Google's Antigravity terms); record the answer per plan in §13 | A table in §13 with a link and the date for each plan; MV-5 and MV-6 offer only the plans marked allowed |
| **MV-1** · every key | §5.1: API keys to a server, the build machine and the Worker; `capabilities.models`; `cloudModel` keeps a model whose provider is there | `server-keys.test.ts` (both engines real): an agent on an Anthropic key moves and keeps its model; a key changed on the Mac reaches the server on Update; a restore keeps it. `packages/cloud/test/keys.test.ts`: the Worker answers with a non-OpenRouter provider (a fake one) |
| **MV-2** · search everywhere | §6: backends in `tools/web.ts`, the search key in Settings, `capabilities.search` | `runtime/test/web-search.test.ts`: the order (provider, OpenRouter, Brave) against fakes, one missing at a time; the Mac with no OpenRouter key searches through Brave; `packages/cloud/test/web.test.ts` the same in Miniflare |
| **MV-3** · one move | §4.1, §4.2, §10: `movePlan`, `move` as an operation, chats' and Build's checks, Bring everything back, the sheet in the app | `move-all.test.ts` (both engines real): a selection of two agents, a chat, a Build session, a temporary chat and an agent with a folder automation gets the right statuses; Set up all sends the missing key; the move ends with four things up and two here; an engine stopped halfway finds the operation `interrupted` and goes on; Bring everything back returns all four. App: a snapshot of the sheet (`scripts/app-smoke.sh`) |
| **MV-4** · connectors complete | §7: Connect from the plan, GitHub and Outlook for the cloud, settings that follow, local MCP added to a server | `connectors-cloud.test.ts` grows: a tool turned off on the Mac is off in the cloud, "don't ask" there too; GitHub's tools for a cloud agent with the server's device code (a fake GitHub); a local MCP server from a moving chat is added to the server with its secret asked, probed and used there |
| **MV-5** · plans on a server | §5.2 for the plans MV-0 allows | `server-plans.test.ts`: pi's sign-in run on the server against a fake OAuth provider (device code, and a loopback redirect relayed through the Mac); the server's chat answers on the plan; the Mac's own sign-in untouched; a plan not allowed is refused with its words |
| **MV-6** · coding agents on a server | §5.3: install into `/data/tools`, sign-in rows, moves allowed to a server, the summary start | `server-coding-agents.test.ts` with the fake agents the engine already has (`claude-code-fake.ts`, `acp-fake-agent.ts`) installed as the server's: a chat that ran in Claude Code moves, its next turn starts from a summary on the server's Claude Code, approvals reach the Mac's tray; the same chat to Cloudflare stays with its line. Once by hand: real Codex and Claude Code on a real server |
| **MV-7** · through your Mac | §8: parked steps, local MCP and granted files through the bridge | `server-bridge.test.ts` grows: with the bridge down, a reminder parks; the bridge comes back and it runs once, the agent told; a parked step older than a day asks; a local MCP tool and a granted file answered through the bridge; nothing runs for a grant the Mac no longer has |
| (48) U5, U6 | Computer use through your Mac, then a desktop of its own on a server | As 48 §6 |

**Order:** MV-0 (no code), MV-1 and MV-2 (small, and every move needs them), MV-3 (the step the user asked for),
MV-4, then MV-5 and MV-6 as MV-0 allows, MV-7. MV-1 to MV-4 don't depend on MV-0.

**Not verified on real accounts in any phase above** until the user's block (30 §12, 33 §12) is done: a real Worker
after Update, a real server, real Google, Notion and Linear servers.

## 12. Questions for you

1. **MV1/MV12:** "Move everything" by default to your server when there is one, with Cloudflare for agents and chats
   only? Or let each thing pick?
2. **MV4/MV5:** if MV-0 finds a plan's terms don't allow it (§13 for Claude), keep that plan on the Mac and use its
   API key in the cloud, or don't offer the coding agent there at all?
3. **MV5 and 31 CA9:** may agents and automations run on a coding agent on your server (unattended runs on a plan),
   or only conversations you're in?
4. **MV6:** is continuing from a summary enough, or should a coding agent's own session move with it (Claude Code's
   and Codex's session files rewritten for the server's paths), later?
5. **MV7's search key:** Brave, Tavily or Exa as the one offered first?
6. **§8:** a parked step that waited more than a day: ask, or run anyway?

## 13. Not verified, and sources

- **Claude plans outside Claude's own apps.** Anthropic's Claude Code legal page (updated 2026-02-19, per press
  coverage) says OAuth from Free, Pro and Max is for Claude Code and Claude.ai only, and that using it in any other
  product, tool or service, the Agent SDK included, isn't permitted. Anthropic's help center has since announced a
  monthly Agent SDK credit for plans (from 2026-06-15) covering the Agent SDK, `claude -p` and third-party apps built
  on it. The two read differently; no clear resolution was found (2026-12-14). Piopio runs Claude Code through the
  Agent SDK **on the Mac today**, so this is a question for 31 as well, not only for the cloud. MV-0 settles it before
  MV-5 and MV-6. *(2026-12-24: read again, with OpenAI's and Google's, for use on the Mac: [62](62-use-in-order.md) §6.)*
- **Codex on a remote machine:** OpenAI documents `codex login --device-auth` (beta) for headless machines, turned on
  in ChatGPT's security settings, and copying `~/.codex/auth.json` as a fallback (which this spec doesn't use).
- `claude setup-token` for a long-lived token on a server; Antigravity CLI's login without a browser on the machine.
- Provider-native web search through pi-ai (MV7's first backend).
- A Microsoft client for Outlook in the cloud.
- Whether pi's sign-in flows with a loopback redirect accept a code relayed from another machine.

Sources: [Claude Code legal and compliance](https://code.claude.com/docs/en/legal-and-compliance) ·
[The Register, 2026-02-20](https://www.theregister.com/2026/02/20/anthropic_clarifies_ban_third_party_claude_access) ·
[Claude Help Center: the Agent SDK with your plan](https://support.claude.com/en/articles/15036540-use-the-agent-sdk-with-your-claude-plan) ·
[OpenAI Codex authentication](https://developers.openai.com/codex/auth)
