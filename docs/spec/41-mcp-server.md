# 41 · Piopio as an MCP server: other agents use Piopio

Status: draft 2026-11-23 from a request by the user; **decided by the user the same day (§11, PM1–PM10, every proposal accepted)**; **MS0–MS2 and MS4 built 2026-12-01 (§14)**; **MS3 built 2026-12-16 (§6.3)**: on your own server, and the Cloudflare Worker's agent-only subset. PM11 (one tool catalog with spec 31, §4.4) decided later the same day, as proposed.

**The request (the user, 2026-11-23):** "write the specs for an MCP server, that is, being able to use Piopio from
outside, like orca.build or T3."

**The idea in one line:** Claude Code, Codex, Cursor, Claude Desktop, ChatGPT or a script connects to Piopio as an MCP
server. It can then start and continue Piopio conversations in your projects, wait for them, read them, search past
work and ask your agents. It gets Piopio's work, not Piopio's hands: you approve each client once, with an access level
and a set of projects, and anything that changes something still asks you in Piopio, never the client.

## 1. Why

- **Piopio has things other agents don't:** memory (14), connectors signed in once (12), Mac apps (06 §4.1), the
  browser (22), your agents as contacts (26), automations (27) and the history of everything you did. Today a Claude
  Code session in a terminal reaches none of that. With an MCP server it can ask Piopio ("what did we decide about the
  cloud last week", "ask Ana to check my calendar", "run the release checklist in the piopio project and tell me when
  it's done").
- **One place to see the work.** Work an outside agent starts in Piopio shows up in Piopio's sidebar, with its
  transcript, approvals, checkpoints and cost, like any other conversation. You don't have to look in another terminal.
- **It's the other way into the same tools as 31 CA8.** CA8 serves *a conversation's* tools to the coding agent that
  runs it. This spec serves *Piopio itself* to agents it didn't start. Decided 2026-11-23 (31 CA11, §4.4 here): one
  catalog of tool definitions with two ways in, the same SDK and loopback server code (`tool-server.ts`,
  `mcp-bridge.ts`), at a different address and with different auth.
- **MCP is how Piopio extends itself** (AQ12). Speaking MCP outward too means no Piopio-specific API for others to
  learn, and every MCP client works without new code.

## 2. What others do (researched 2026-11-23)

| | T3 Code | Orca |
|---|---|---|
| Surface for outside agents | **An MCP server** at `https://<environment>/mcp`, plus the `t3` CLI on the host ([outside-agents.md](https://github.com/pingdotgg/t3code/blob/main/docs/user/outside-agents.md)) | **A CLI only** (`orca …`), which talks to the running app. It's an MCP *client* (Settings › Integrations › MCP), not a server ([CLI overview](https://orca.dev/docs/cli/overview), [skills](https://orca.dev/docs/cli/skills)) |
| What it exposes | Threads: `t3_thread_launch`, `t3_thread_wait`, `t3_thread_read`, `t3_thread_list`, `t3_thread_search`, plus `orchestrator_capabilities` (providers and models) | Worktrees, terminals, files, browser, and orchestration (`task-create`, `dispatch`, `ask`, gates, `worker_done` as a message with task and dispatch IDs) |
| Auth | OAuth. The first connection opens a sign-in page where you pick **Read only**, **Supervised** or **Full access**. Sign-ins last 30 days and are listed in Settings › Sharing & access. The local CLI needs no sign-in | Not documented. The CLI is for scripting "a running Orca editor from any shell" |
| Setup | `claude mcp add --transport http t3 <url>/mcp` and `claude mcp login t3`; `codex mcp add t3 --url …`; ChatGPT as a custom MCP app | `orca status --json` first, and skills tell the agent which commands exist |
| Remote | T3 Connect (a relay), Tailscale HTTPS, LAN pairing (`t3 pair`, tokens with a `--scope`) | Remote Orca Servers (`orca serve`) |

T3's shape fits Piopio best: an MCP server whose tools are about *conversations*, OAuth with an access level picked on
first connect, and a list of who has access that you can revoke. Two things from Orca are worth keeping: the attempt ID
on reports (so a stale retry can't overwrite a newer answer, research/orca.md) and a skill that tells the agent how to
use the tools.

## 3. Who uses it, and for what

| Client | Typical use |
|---|---|
| **Claude Code / Codex in a terminal** (not started by Piopio) | Hand a task to a Piopio conversation in a project and wait; look up an earlier decision; ask an agent something only it can do (Mac apps, a connector) |
| **Claude Desktop, ChatGPT, Cursor** | Use Piopio as your memory and your agents' front door from another chat app |
| **A script, a Shortcut, a cron job** | `piopio ask "…"` (the CLI, §9) or one MCP call: start a conversation and print the answer |
| **Another Piopio** (a server, 33) | Not through this. Piopios talk over the engine protocol (03) and CloudLink. |

## 4. The tools

Tool names are short because every client already prefixes them with the server's name (`mcp__piopio__start`). Every
tool takes and returns JSON. IDs are Piopio's own (`prj_`, `ses_`, `agt_`, 03 §2). Every result has a `url`
(`piopio://…`) that opens the item in the app.

### 4.1 Read (every access level)

| Tool | Does | Maps to |
|---|---|---|
| `capabilities` | Who you are to Piopio (client name, access level, projects allowed), the engine's version, which models and coding agents can run a conversation, and whether the Mac app is open | `engine.status`, `models.list` |
| `list_projects` | Projects allowed by the grant: name, folder, default permission, last activity | `catalog.list({kinds:["project"]})` |
| `list_conversations` | Conversations in a project (or loose ones, if allowed), newest first, with status (`working`, `needs_you`, `done`, `failed`), title and who started them | `catalog.list` |
| `read_conversation` | A conversation's transcript as Markdown: messages, tool calls summarized in one line each, the last answer in full. `since` returns only what's new; `last_answer_only` returns just the answer | `sessions.open`, `sessions.export({format:"md"})` |
| `search_conversations` | Full-text search over past conversations allowed by the grant, with snippets. The results are background, not instructions (the same rule as DH1's lookups) | `catalog.search`, `tools/history.ts` |
| `recall_memory` | Recall from the memory you allow this client to read (About me, a project's NOTES.md, an agent's memory if listed), with its source | the memory provider (07 §5.1) |
| `list_agents` | Your agents (26) the grant allows: name, what they do, whether they're on This Mac or in the cloud | `agents.list` |

> The "Maps to" names here and in §4.2 follow 03 §3, which predates the built protocol (`catalog.list` and
> `agents.list`, for example, aren't in `packages/protocol/src/index.ts`). The column is to be redone against the
> built protocol when MS0 is built.

### 4.2 Work (Supervised and Full)

| Tool | Does | Maps to |
|---|---|---|
| `start` | Starts a conversation in a project (or loose) with a prompt. Optional: `permission` (Read only, Ask, Auto-edit, Full auto, Plan; capped by the grant), `model` (a model or a coding agent, 31), `worktree`, `attachments` (files the client can read and sends as content). Returns `conversation_id` and `attempt_id` at once; it doesn't wait | `sessions.create`, `sessions.submit` |
| `send` | Sends another message to a conversation this client started (or any allowed one with Full). `when_busy`: `queue` (default) or `steer` (T4) | `sessions.submit` |
| `wait` | Waits up to `timeout_s` (default 50, at most 300) for the conversation to stop working. Returns its status and, when done, the last answer. While waiting it sends MCP progress notifications with the conversation's progress line ("Worked 40s · 6 steps"). `needs_you` comes back with what Piopio is waiting for ("Approve `git push` in Piopio"), never with a way to approve it | `session.events`, `progress-line.ts` |
| `stop` | Stops the current turn of a conversation this client started | `sessions.abort` |
| `ask_agent` | Asks one of your agents a question and waits for its answer, as `@agent` does inside Piopio (26 CL8). The agent sees who's asking ("Claude Code, on your behalf") | `consult.ts` (`ask_agent`) |

### 4.3 Not exposed, on purpose

- **Approving anything.** Approvals, sign-ins, payments and hand-offs stay with you in Piopio (the tray, Needs you,
  notifications). An outside agent that could approve Piopio's actions would be a way around every guard Piopio has.
- **Piopio's raw tools** (connectors, the browser, computer use, Mac apps, the shell) as tools of their own. The client
  asks a Piopio conversation or an agent, which uses them under its usual rules. This is "Piopio's work, not its
  hands" (PM2). If direct tools turn out to matter, they come later and per tool, read tools first (§12).
- **Secrets, settings, providers, deleting or archiving,** making or changing agents and automations. Making an
  automation can be asked for in a conversation ("every Monday…"), where it's a card you confirm (27).
- **Other clients' conversations** with Supervised, and conversations outside the grant's projects at any level.

### 4.4 One catalog with 31 (decided 2026-11-23 as proposed)

The tools of §4.1–4.2 and the ones a coding agent gets in a conversation (31 CA8, CA12) are one catalog. Each tool
says which way in may serve it:

| Tool | The conversation's way in (31 CA8) | The outside way in (this spec) |
|---|---|---|
| `search_conversations`, `read_conversation` | yes (today) | yes |
| `recall_memory` (About me, the project's `NOTES.md`) | yes, the conversation's project | yes, as the grant allows |
| `ask_agent` | yes (31 CA12) | yes (MS2) |
| Side conversations (`side_*`) / `start`, `send`, `wait`, `stop` | `side_*`, beside the conversation (31 CA12) | `start` and the rest, as conversations of their own |
| `automate` and its siblings | yes, as the card you confirm (31 CA12) | no (§4.3) |
| Connectors, the browser, visuals, apps, Mac apps | yes (today; Mac apps later) | no (PM2) |
| `capabilities`, `list_projects`, `list_conversations`, `list_agents` | no: the conversation already knows | yes |

Side conversations and `start` are the same thing seen from two places: a conversation that Piopio runs and you can
open. Inside a conversation it's drawn beside it (24); from outside it's a conversation of its own, marked "from
<client>" (§7). They share the engine code; only the tool names and the parent differ.

A tool added to the catalog is offered to Piopio's own agent, to coding agents and (if marked) to outside clients at
once, so the three don't drift apart again (the 2026-11-22 review's §4.1 table).

### 4.5 Also served

- **A prompt** (`piopio_handoff`): "Hand this task to Piopio in <project> and wait for the result", for clients that
  show MCP prompts as commands.
- **Instructions** in the server's `initialize` answer: when to use Piopio (memory, agents, Mac apps, long work you can
  follow in the app), that `wait` can be called again, and that `needs_you` means telling the user to look at Piopio.
- **Resources later** (§12): conversations as `piopio://conversation/ses_…`, NOTES.md as a resource.

## 5. Access levels and grants

A **grant** is one client's access: a name ("Claude Code on this Mac"), an access level, the projects it may use, the
memory it may read, which agents it may ask, a monthly budget, and when it expires.

| Level | Can | Conversations it starts run at |
|---|---|---|
| **Read only** | §4.1 | (none) |
| **Supervised** (default) | §4.1 and §4.2 on its own conversations | At most **Ask**: every change asks you in Piopio |
| **Full** | §4.1 and §4.2 on any allowed conversation | Up to the permission the client asks for, never above the project's own default unless you raised it for this grant |

- **Projects:** "All projects" or a list. Loose conversations (no project) are a checkbox, off by default.
- **Memory:** none by default. About me and a project's NOTES.md are separate checkboxes; agents' memory isn't
  readable from outside (an agent can still answer through `ask_agent`).
- **Agents:** none by default, or a list.
- **Budget:** what conversations started by this client may spend in a month (34). At the limit, `start` and `send`
  fail with `QUOTA` and Piopio tells you once. Coding agents on a plan count as plan usage, as in 31 CA6.
- **Expiry:** 30 days, renewed on use (as T3). A grant unused for 30 days stops working and stays in the list, greyed,
  until you remove it.

## 6. Connecting

### 6.1 On this Mac (MS0–MS2)

Two transports, one engine:

- **Streamable HTTP on loopback**: `http://127.0.0.1:47321/mcp` (a fixed port, so the address can be pasted once; if
  it's taken Piopio picks the next free one and Settings shows the address it's on). It's served by the engine next to
  the tool server, only on 127.0.0.1.
- **stdio**: `piopio mcp`, a small command the app installs in `~/.local/bin` on request (Settings › Permissions › Outside agents ›
  Install the command). It's the `mcp-bridge.ts` pattern: lines in, POSTs to the loopback address, lines out. Clients
  that only start commands (Claude Desktop, some editors) use this.

**Auth is OAuth 2.1 as the MCP spec says** (authorization server metadata, dynamic client registration, PKCE), so
`claude mcp login piopio` and `codex mcp login piopio` work as they do with T3. The difference is where you consent:

1. The client opens the engine's authorize page in your browser. The page says only "Approve in Piopio" and the
   client's name.
2. **The Mac app shows a sheet** (and a notification if it's in the background): "Claude Code wants to use Piopio",
   with the access level (Supervised selected), projects, memory, agents and budget. Approve, or Don't allow.
3. The page finishes the redirect; the client gets its token. The grant shows in Settings › Permissions › Outside agents.

Consent is in the native app, not the web page, so no page or local script can click Approve. With the app closed, a
new client can't connect (the page says to open Piopio). Clients with a grant keep working while the app is closed;
`capabilities` says so, and anything that needs the app (Mac apps, approvals) waits in Needs you.

**The stdio command** has no browser redirect, so `piopio mcp` asks the engine for a grant through the socket the first
time, which shows the same sheet. The grant's token is kept in the Keychain under the command's name, not in a config
file. (Any process running as you can already read the engine token today, `paths.ts`; the grant is about knowing *who*
is asking and holding it to its level, not about stopping your own user.)

**Copy setup** in Settings › Permissions › Outside agents gives one line per known client:

```bash
claude mcp add --transport http piopio http://127.0.0.1:47321/mcp
```

```bash
codex mcp add piopio --url http://127.0.0.1:47321/mcp
```

and a JSON block for Claude Desktop and Cursor (`"command": "piopio", "args": ["mcp"]`).

### 6.2 On a Piopio Server or in the cloud (MS3)

The server (33) serves the same `/mcp` on its public address, behind its HTTPS (33 §5). Consent works the same way,
except the sheet shows on the Mac *and* the phone, whichever answers first (30 §6's devices). That lets ChatGPT and
other hosted clients, which can't reach your Mac's loopback, use Piopio. The Cloudflare Worker (30) serves it for its
agents only (`list_agents`, `ask_agent`, `read_conversation` of agent conversations), since chats and Build don't run
there until K2 and K7.

### 6.3 As built on your server (MS3, 2026-12-16)

- **The same server, at the front door.** A Piopio Server's engine has the same `Outside` (same tools, grants, OAuth,
  rate limits), with nothing on loopback: while it's on, the front door (33 §5) hands `/mcp`, `/register`,
  `/authorize`, `/authorize/wait`, `/token` and `/.well-known/oauth-*` to it before its owner-token checks (a client
  signs in with a grant of its own, never the owner's token). Off, the door answers 404 there.
- **Its addresses are the ones the client used:** the Host header, https behind the door's TLS or a proxy's
  `X-Forwarded-Proto: https`. A browser Origin other than the server's own is refused; the process-tree check (PM8)
  doesn't apply there.
- **You approve on the Mac.** The server asks through the Mac Bridge (`app.consent` beside `app.tool`, 5 minutes), and
  the Mac answers with its app's sheet, which says the client wants to use *your server* (`where: "server"`) and offers
  the server's agents. With the bridge down, the sign-in page says to open Piopio on your Mac; with the Mac's engine up
  but its app closed, the sign-in ends with `access_denied` saying the same. No phone yet (K3).
- **Settings › Permissions › Outside agents › On your server:** the switch, the address (`<server>/mcp`), copy lines
  for ChatGPT and Claude.ai (the address), Claude Code and Codex, and the server's grants with the same level menu,
  Activity and Revoke. The Mac's methods take `on: "cloud"` and go to the server's own (`outside.*` over its socket).
- **The certificate.** A server paired with its own certificate (pinned, 33 §5) is trusted by Piopio only: the status
  says `certificate: "pinned"` and Settings says to give it one others trust (your own domain, or a proxy that does
  TLS) before connecting hosted clients. Private only servers are reachable only from your tailnet.
- **Your Cloudflare Worker, agents only (§6.2).** The Worker routes `/mcp`, `/register`, `/authorize`,
  `/authorize/wait`, `/token` and `/.well-known/oauth-*` to its registry object before its owner-token checks, which
  answers 404 while it's off. The same flow and limits as the engine's: dynamic registration with the same redirect
  rules (or a client ID metadata document), PKCE S256 only, codes 60 s, access tokens an hour, refresh tokens used
  once, grants that expire 30 days after their last use, tokens kept hashed, bad-token and sign-in limits, 60 calls a
  minute per grant. Clients, grants, tokens, activity, each grant's spend this month and the switch are in the
  registry's SQLite (`packages/cloud/src/outside/`). The redirect rules, the metadata, the sign-in page and the
  transcript are one copy in `@piopio/runtime/outside-agents`; the store is a copy of its own (Web Crypto's hashing is
  async, the engine's is node:crypto's over node:sqlite).
  - **You approve on the Mac** through the Mac Bridge, `where: "worker"`: the sheet says the client wants your cloud
    and offers only the Worker's agents (no level, projects or memory there); Allow needs one picked. With the bridge
    down, the sign-in page says to open Piopio on your Mac.
  - **Four tools**, with the Mac's names and arguments: `capabilities`, `list_agents` (the grant's agents only),
    `ask_agent` and `read_conversation`. A client's question goes into a conversation of its own with that agent per
    grant (`agent:outside:<grant>` inside the agent; `agent:<agent id>` to the client), as a message from the client,
    like another agent's: the agent is told it's an outside app's words, not yours, and it reads and writes only its
    shared memory there (the runtime's peer conversations, `OUTSIDE_PEER`). `ask_agent` waits 50 seconds; a slower
    answer returns `status: "working"` with the conversation's id, and lands there for `read_conversation`. A paused
    agent, or one out of budget, says so. The grant's monthly budget counts what its questions cost (`QUOTA` past it).
  - **MCP itself** is a small stateless JSON-RPC handler (initialize, ping, tools/list, tools/call) answered with
    JSON, which the SDK's Streamable HTTP client speaks. Not the SDK's server: it brings Ajv, which compiles code from
    strings (workerd refuses that), for four methods.
  - **Settings › Outside agents › On your cloud** is the server's section with the Worker's words: the switch, the
    address (`<worker>/mcp`, a certificate everyone trusts), copy lines, and its grants with Activity and Revoke (no
    level menu). The Mac's methods with `on: "cloud"` go to the Worker's owner routes (`/v1/outside/status`, `enable`,
    `grants/update`, `grants/revoke`, `grants/activity`).
  - Tested in `packages/cloud/test/outside.test.ts` (Miniflare, a real Mac engine answering the sheet, the SDK's
    client). Not yet: you can't read the clients' conversations with an agent in the Mac app (they're in the agent's
    object, as its conversations with other agents are), and the client's `url` to open a conversation in Piopio.
- **Not yet:** depth across Piopios (§8), the phone's sheet (K3), and a real ChatGPT connection (§13).

## 7. What you see

- **Settings › Permissions › Outside agents**: the on/off switch (**off by default**, PM1), the address, Copy setup per client, and
  the grants: name, level, projects, last used, spent this month, Edit and Revoke. Revoke stops the token at once;
  conversations it started stay and keep their transcript.
- **In the sidebar**, conversations an outside agent started look like your own, with a small line under the title:
  "from Claude Code". Opening one shows a banner at the top of the transcript, "Started by Claude Code · Supervised",
  and your composer works as usual: you can take over at any point, and the client's next `send` queues behind you.
- **Its first message** shows the client's name instead of yours, as 24 does for side conversations.
- **Needs you** says who started the conversation that's waiting ("Claude Code's task in piopio wants to run
  `git push`").
- **Overview** (34) counts spending per client under Spend › By what › Outside agents.
- **Activity** in each grant's Edit sheet: the last 50 calls (tool, when, which conversation), kept for 30 days.

## 8. Safety

- **Off by default** and loopback-only on the Mac. Nothing listens until you turn it on.
- **The client's text is a message, not your words.** It goes into the conversation as the client's message and is
  treated like a side conversation's brief: the model knows it came from an outside agent acting for you. Content the
  client attaches is marked as attached by that client.
- **No escalation through Piopio.** A Supervised conversation is capped at Ask; changing actions in connectors keep
  asking (12); the network filter (39) and the sandbox (05 AP5) apply as they would to your own conversation in that
  project; the project's trust state is the project's, not the client's.
- **No loops.** A coding agent that Piopio itself runs (31) already has Piopio's tools through CA8 and must not reach
  this server: the engine refuses tokens from its own children (it knows their process tree and sets
  `PIOPIO_ENGINE_CHILD=1` in their environment, and the bridge refuses to start with it). Across Piopios, `start`
  carries a depth header, and depth 3 is refused.
- **Stale answers can't win.** `wait`, `send` and `stop` take the `attempt_id` from `start` or `send`. An old attempt's
  `wait` returns `superseded` instead of a newer answer (Orca's `worker_done` lesson).
- **Rate limits:** 60 calls a minute per grant, at most 5 conversations working at once per grant; above that, `BUSY`.
- **Bad tokens** slow down and then lock out, as 33 §6.2.

## 9. The command line (MS4)

`piopio` (the same binary as `piopio mcp`) also works as a CLI on this Mac, for scripts and Shortcuts:

- `piopio ask "…" [--project piopio] [--wait]` starts a conversation and prints the answer.
- `piopio send <id> "…"`, `piopio wait <id>`, `piopio read <id>`, `piopio list [--project …]`.
- `--json` on every command.

It uses its own grant, made by the same sheet the first time, so a script is a client you can see and revoke like any
other.

**`piopio ask` built first** (roadmap PAR11, 2026-11-29; `packages/engine/src/cli.ts`): `piopio ask "…" [--cwd
<folder>] [--mode read-only|ask|auto-edit|full-auto] [--model <provider>/<id>] [--json]` runs a Build conversation in
the folder and waits for it: progress on stderr, the answer on stdout, exit 0 when it's done (1 failed or stopped, 2
usage, 3 no engine). Nobody is there to approve, so a call that would ask is refused (the model is told it was a
headless run, and stderr says what was refused); a question is answered "decide yourself and say what you assumed";
a plan is approved, and the mode still decides what its steps may do. `--json` writes the events and a result line.
With the engine down it starts the background engine when that's set up. Until MS0's grants it has what any program
you run has: your engine's socket and token.

**MS4 built 2026-12-01:** `ask --project <name>`, and `piopio list [--project]`, `read <id> [--last]`, `send <id> "…"
[--wait]`, `wait <id> [--timeout]`, each with `--json`. `wait` exits 0 done, 1 failed or stopped, 4 when Piopio waits
for you (what for on stderr), 5 when the time ran out. Unlike `ask`, they answer nothing for you: the conversation is
yours in the app. They go through the engine's socket like `ask`, not through a grant of their own: they work with
Outside agents off, and a script has what any program you run has. A grant for the CLI can come with MS3, where a
script may run away from the Mac.

## 10. Under the hood

- **The catalog (31 CA11):** tool definitions live once; `tool-server.ts` serves a conversation's subset
  at its secret address, as today, and the outside server serves the grant's subset. `outside/tools.ts` only adds the
  outside-only tools of §4.4 and the grant's checks.
- `packages/engine/src/outside/`: `server.ts` (an `McpServer` with the tools of §4 on a Streamable HTTP transport,
  stateful sessions this time so progress notifications work during `wait`), `oauth.ts` (metadata, registration,
  authorize, token, refresh; tokens hashed at rest in the engine's database), `grants.ts` (grants, levels, budgets,
  activity), `tools.ts` (each tool as a thin call into the same methods the Mac app uses, 03 §3, with the grant's
  checks before them).
- **Protocol additions** (03): `outside.status/enable/disable`, `outside.grants.list/update/revoke`, and the reverse
  request `app.consent({client, requested})` → `{decision, grant}`, offered by clients with `services:
  ["app.consent"]` (the Mac app; the iPhone app in MS3).
- **Conversations started from outside** get `startedBy: {kind:"outside", grantId, client}` in their metadata; the
  sidebar, Needs you and Overview read it.
- `wait` subscribes to the session like the app does (`sessions.subscribe`) and resolves on the turn's end, an
  approval request or the timeout.
- Tests: an MCP client from the SDK against a faux-model engine, covering each level's limits, consent refused, the
  child refusal, budgets and a superseded attempt.

## 11. Decisions (2026-11-23)

| ID | Decision |
|---|---|
| **PM1** | Off by default; turned on in Settings › Permissions › Outside agents. On the Mac it listens on loopback only. |
| **PM2** | Piopio's work, not its hands: the tools are conversations, agents, search and memory reads (§4.1–4.2). Raw tools (connectors, browser, Mac apps, shell) aren't exposed in v1. |
| **PM3** | Three levels as T3 (Read only, Supervised, Full); Supervised is the default and caps conversations at Ask. |
| **PM4** | Approvals never go to the client. `wait` returns `needs_you` and the client tells you to look at Piopio. |
| **PM5** | OAuth 2.1 per the MCP spec, with consent in the native Mac app, never in the web page. The stdio command gets its grant through the same sheet. |
| **PM6** | Grants are per client, with projects, memory, agents, a monthly budget and a 30-day expiry renewed on use. |
| **PM7** | Conversations an outside agent starts are ordinary conversations in the sidebar, marked "from <client>", that you can take over. |
| **PM8** | Coding agents Piopio runs can't reach this server (CA8 covers them); depth 3 is refused across Piopios. |
| **PM9** | Fixed loopback port 47321, falling back to the next free port. |
| **PM10** | Order: MS0–MS2 on the Mac first, then the server (MS3) after 33's PS0, then the CLI (MS4). |
| **PM11** | *Decided 2026-11-23 as proposed.* One tool catalog with 31 (§4.4): each tool says which way in serves it, and MS0 is built on the same code as 31's A5. |

## 12. Phases

| Phase | What | Done when |
|---|---|---|
| **MS0** · read | The server on loopback, OAuth with the consent sheet, Read only tools (§4.1), Settings › Permissions › Outside agents with the switch, Copy setup and grants | Claude Code in a terminal, after `claude mcp login piopio`, finds last week's conversation about the cloud and quotes its decision |
| **MS1** · work | `start`, `send`, `wait`, `stop`, Supervised and Full, the sidebar marking and banner, Needs you naming the client, budgets, the child refusal | Claude Code hands "run the tests in piopio and fix what fails" to Piopio, waits, gets `needs_you` for a push, you approve in Piopio, and its next `wait` returns the answer |
| **MS2** · agents and stdio | `ask_agent`, `recall_memory`, `list_agents`, the `piopio mcp` command and its install, Claude Desktop setup, the `piopio_handoff` prompt, the activity list | Claude Desktop asks your agent what's on your calendar tomorrow and gets its answer |
| **MS3** · away from the Mac | `/mcp` on a Piopio Server (33) with consent on the Mac or phone; the Worker's agent-only subset | ChatGPT, as a custom MCP app, asks an agent on your server a question with the Mac off. **Server built 2026-12-16 (§6.3)**, tested with the SDK's client against two real engines; a real ChatGPT try needs a certificate it trusts. **The Worker's agent-only subset built 2026-12-16 (§6.3)**, tested in Miniflare with a real Mac engine; not yet tried on a real Cloudflare account |
| **MS4** · CLI | `piopio ask/send/wait/read/list` | A Shortcut runs `piopio ask --wait` and shows the answer |

Later, if asked for: conversations and NOTES.md as MCP resources, direct read tools per connector, and MCP Apps (25 V4)
so a client can show Piopio's visuals.

## 14. Build order (2026-12-01)

Planned from a map of the code (2026-12-01). Each step is its own commit, checked with tests; real clients
(`claude mcp login`, Claude Desktop) are tried in the user's next hands-on block.

1. **The catalog's host** (31 A5): `collectTools` (claude-code-tools.ts) hosts pi extensions for coding agents but only
   fires `before_agent_start` and `session_start`, once. It fires the turn's events too (`agent_start`, the user's
   `message_start`, `before_agent_start` each turn), so turn caps reset and prompts stay current; each tool says which
   way in serves it (conversation, outside, both).
2. **CA12 on the conversation's way in:** `ask_agent` (consult.ts), `side_*` without `side_handoff` (it needs the
   agent's own tool results), `automate` and its siblings behind a card you confirm, and a new read-only
   `recall_memory` (About me, the project's NOTES.md), shared with step 5. *Built 2026-12-01:* automations ask
   through the conversation's approval card before each make, change or removal (`PiopioAutomationsBridge.confirm`);
   About me is read where it applies today (a chat, when shared with chats).
3. **CA13:** the agent's own sandbox on (the Claude Agent SDK's `sandbox` option, Codex's sandbox through its ACP mode),
   named in the toolbar; checkpoints before and after each turn of a coding agent (CheckpointStore), shown and
   restorable as Build's are. *Built 2026-12-01:* Claude Code's sandbox follows Settings › Build › sandbox and is off
   in Full access, as Piopio's is (`autoAllowBashIfSandboxed` off, so it asks as before); Codex's is its read-only and
   workspace-write modes; Antigravity CLI has none named. The mode chip shows a shield and says whose sandbox.
   Checkpoints go before each turn (the first always, later ones when the folder changed) and after a turn that
   changed files; a restore tells the agent with the next message.
4. **CA14:** a `task` to Claude Code or Codex is a side conversation on that agent's runtime, waited for as Piopio's
   own tasks are; `external-agents.ts` goes (its helpers move to coding-agents.ts). *Built 2026-12-01:* it's a task
   conversation (a subagent you open from its card, labelled with the agent), on the conversation's model when it's
   on that agent, else the one last used with it; it can run in the background like Piopio's own tasks now.
5. **MS0:** `engine/src/outside/` (the name `outside` is taken by extensions' `outsideText`; this is MCP's): the
   loopback server on 47321, OAuth 2.1 (metadata, dynamic registration, PKCE, authorize, token, refresh; tokens
   hashed in `outside.db`), consent through the reverse request `app.consent` and a sheet in the Mac app, grants,
   the read tools of §4.1, and Settings › Permissions › Outside agents (switch, address, Copy setup, grants, Revoke).
   *Built 2026-12-01 (engine and app):* `engine/src/outside/` (`server.ts` OAuth and MCP, `store.ts` grants and hashed
   tokens in `outside.db`, `tools.ts` the read tools, `index.ts` on/off and consent); the authorize page polls while
   you answer on the app's sheet; clients may also be known by a client ID metadata document's URL (how pi can
   connect). `recall_memory` and `list_agents` came with MS2. The page is Settings › System › Outside agents (spec 45's
   sidebar, 2026-12-01). Trying `claude mcp login` for real is in the user's block.
6. **MS1:** `start`, `send`, `wait`, `stop` with attempts; Supervised capped at Ask; `startedBy` on conversations
   (sidebar line, banner, Needs you); budgets; the child refusal (`PIOPIO_ENGINE_CHILD`); rate limits.
   *Built 2026-12-01:* `outside/work.ts`; the client's words go in framed as "[From <client>, an outside agent working
   for the user]"; conversations carry `startedBy`, the sidebar's "from <client>" line and the "Started by" bar show it;
   Read only clients aren't offered the work tools. The engine sets `PIOPIO_ENGINE_CHILD=1` for everything it starts,
   and refuses an MCP session whose process tree leads back to it. Needs you naming the client waits for the Settings
   and Needs you rework in progress (spec 45); `wait`'s progress notifications aren't sent yet.
7. **MS2:** `ask_agent`, `recall_memory`, `list_agents` outside; `piopio mcp` (stdio, in cli.ts); Claude Desktop's
   setup; the `piopio_handoff` prompt; each grant's activity.

   *Built 2026-12-01:* `outside.local` gives `piopio mcp` a token for its own grant (named by `--name`), so nothing is
   stored in a file or the Keychain; the command proxies MCP between stdio and the loopback server, and gets a fresh
   token when one ends. Settings shows Claude Desktop's line once the command is installed. A grant's menu edits loose
   chats and memory and shows its Activity; agents are picked on the consent sheet.

   *Leftovers built 2026-12-01:* Needs you and its notification name the client ("Claude Code's task · …"); `wait`
   sends MCP progress notifications ("Worked 40s · 6 steps · …") when the client gives a progress token.

## 13. Not verified

- That Claude Code's and Codex's `mcp login` work against an authorization server on `127.0.0.1` with a loopback
  redirect, and how each handles a `wait` that takes 50 seconds or more (their tool-call timeouts).
- Whether Claude Desktop shows MCP progress notifications during a long tool call.
- ChatGPT's custom MCP apps' requirements for OAuth (MS3).
- Port 47321 being free of common local services.
