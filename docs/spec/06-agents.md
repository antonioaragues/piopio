# 06 — Agents mode

Personal agents that are **proactive**, **live inside your messaging apps**, **run on schedules**, and **talk to each other** (decision A1). Authored on the Mac, running 24/7 on the user's Cloudflare account.

> **Since 30 CT1 (decided 2026-11-19; K1 built the same day, 30 §13):** new agents start on this Mac and run there,
> even with a cloud connected. You put one in your cloud with Keep it always on in its header, and bring it back
> with Move to This Mac (§11's note).

## 1. Concepts

```
Agent ── Definition (versioned)
  ├─ Persona & instructions
  ├─ Model(s), budget
  ├─ Tools: built-ins · MCP (remote) · HTTP · codemode · other agents
  ├─ Memory (agent-wide + per contact)
  ├─ Contacts (owner + allowlist) ── Channels (In-app, Telegram, WhatsApp)
  ├─ Schedules (cron / one-off) · Heartbeat · Triggers (webhooks)
  └─ Policies: quiet hours, outbound limits, approvals
```

## 2. Agent Definition

A folder that is a git repo (auto-committed on every save → history, diff, rollback):

```
~/Piopio/Agents/coach/
├─ agent.json          # structured config (schema below)
├─ instructions.md     # persona + behavior (system prompt section)
├─ skills/             # optional skills (SKILL.md format)
└─ knowledge/          # optional files (uploaded to R2 on deploy)
```

```jsonc
// agent.json (schema v1)
{
  "id": "agt_01J…", "slug": "coach", "name": "Coach", "avatar": "🏋️",
  "models": { "default": "anthropic/claude-sonnet-x", "utility": "google/gemini-flash-x" },
  "thinking": "low",
  "tools": {
    "builtin": ["web_search", "web_fetch", "memory", "schedule", "send_message", "http_request", "codemode", "files"],
    "mcp": [{ "name": "strava", "url": "https://…/mcp", "auth": "secret:STRAVA_MCP_TOKEN" }],
    "agents": ["agt_nutrition"]          // agents this one may contact
  },
  "contacts": [
    { "id": "owner", "name": "Antonio", "role": "owner",
      "channels": { "telegram": "123456789", "whatsapp": "+34…" }, "preferred": "telegram" },
    { "id": "c_maria", "name": "María", "role": "contact", "channels": { "whatsapp": "+34…" } }
  ],
  "channels": { "telegram": { "bot": "secret:TG_COACH_TOKEN" }, "whatsapp": { "phoneNumberId": "…", "token": "secret:WA_TOKEN" } },
  "schedules": [
    { "id": "morning", "cron": "0 8 * * 1-5", "tz": "Europe/Madrid",
      "prompt": "Plan today's training given yesterday's log.", "deliverTo": "owner" }
  ],
  "heartbeat": { "every": "4h", "activeHours": "08:00-22:00", "prompt": "Anything worth telling the owner now?" },
  "triggers": [{ "id": "strava", "type": "webhook", "prompt": "New activity: {{body}}" }],
  "policies": {
    "quietHours": "22:30-07:30", "urgentBypassesQuiet": false,
    "maxOutboundPerDay": 20, "maxOutboundPerContactPerDay": 5, "budgetUsdPerMonth": 15,
    "requireApproval": ["send_message:to_non_owner", "http_request:POST", "mcp:*:write"],
    "unknownSenders": "ignore" // ignore | reply_canned | ask_owner
  }
}
```

> **Since 27 §6 (built on the Mac 2026-11-18; 27 is a draft, not yet confirmed):** on the Mac, agent definitions lose
> `schedules`, `heartbeat` and `triggers`; they became automations, objects of their own (27 §5), and a template's
> schedule (AD4) shows as the automation it will make (21 §10's note). The cloud keeps them for now (27 §10).

- **AD1** Two ways to author, both writing the same files: a **form editor** (tabs: Persona, Model, Tools, Contacts, Channels, Schedules, Policies), and the **Agent Builder** (a chat with a built-in agent that edits the definition through tools and shows a diff before applying).
- **AD2** Secrets are referenced as `secret:NAME` and never stored in the folder. Values live in Keychain locally and in encrypted storage in the cloud.
- **AD3** Validation on save (JSON Schema + semantic checks: cron syntax, contact channel IDs, referenced agents exist). Errors show inline.
- **AD4** Templates: "Personal assistant", "Daily briefing", "Habit coach", "Family helper", "Research watcher". Their avatars are line icons (`symbol:<SF Symbol>`), not emoji. `agents.templates` also returns each template's instructions and first schedule, and `agents.create` takes `instructions` and `schedule` (a cron, or null for none) so the start page can set them (2026-11-03). A template's schedule names no time zone: the agent gets the person's, and an agent with none of its own takes the Mac's when it moves to the cloud (2026-12-22).
- **AD5** **The Builder interviews first** (from the Grok Bot review, docs/research/grok-bot.md). A new agent opens in the Builder chat, which introduces the agent and asks two or three question cards (UI7) before writing anything: what it's for, which apps and people it works with, and how it should reach you. It then shows the drafted definition as a diff to apply. A template only fills the first answers. The form editor stays the place for later edits and for people who prefer it.

> **Since 19 §9 (built 2026-11-10):** an empty agent interviews you itself. An agent created with no instructions and
> no template opens its own chat with a greeting, asks at most three short questions, then calls `set_up` (21 §10 has
> the app's side). Where AD1 and AD5 put a new agent's interview in the Builder chat, that is history.

## 3. Runtime (shared Node/Workers code in `@piopio/runtime`)

One agent = **one pi-durable session**. Local dev: Node SQLite. Cloud: `AgentDO` + `PiHarness`.

| Conversation | Ownership | Purpose |
|---|---|---|
| `person:<contactId>` | ownerless | **One conversation per person, unified across channels.** A message from the owner on Telegram, WhatsApp or in-app goes to the same conversation. Replies go back through the channel the message came from. |
| `agent:<agentId>` | ownerless | Incoming agent-to-agent conversation with that peer |
| `run:<runId>` | task | Scheduled runs, heartbeats, triggers. Each run has its own conversation, so runs don't pollute personal chats. The run decides whether to message someone. |
| `builder` | ownerless | (local only) the Agent Builder chat |

Custom docs:
- `piopio.agent-memory` (session scope, rewindable): agent-wide memory, **partitioned**: `owner`, `shared`, `contacts/<id>`. A conversation only sees `shared` + its own partition (+ `owner` if the person is the owner). This is how contacts stay isolated.
- `piopio.agent-state`: outbound counters, quiet-hour queue, budget usage, schedule cursor.

Custom entries: `piopio.channel-in` / `piopio.channel-out` (delivery metadata), `piopio.agent-msg`.

## 4. Built-in tools

| Tool | Behavior |
|---|---|
| `send_message(to, text, attachments?, channel?)` | Proactive or cross-person messaging. `to` = contact id or `owner`. Respects quiet hours (queues), outbound limits, approval policy. |
| `schedule(when, prompt, deliverTo?)` / `list_schedules` / `cancel_schedule` | One-off and recurring reminders created by the agent ("remind me Thursday at 9"). Durable tasks with `sleepUntil`. |
| `remember(partition, fact)` / `recall(query)` / `forget(id)` | Memory operations. Every write shows up in the app's memory view with provenance. |
| `ask_user(question, options, allowOther?)` → answer | A question card (UI7). In a person's conversation it asks that person. In a run it asks the owner, in the owner's chat and the Inbox. The call waits durably, like an approval (AS1), and an unanswered question expires with the approval window. Channels show it as buttons (Telegram inline keyboard, WhatsApp reply buttons for up to 3 options, a numbered list beyond that). "Something else" is a free reply. |
| `ask_agent(agentId, message)` → reply | Synchronous-style delegation (§7). |
| `tell_agent(agentId, message)` | Fire-and-forget notification to another agent. |
| `web_search`, `web_fetch` | As in Chat. |
| `http_request(method, url, headers, body)` | Domain allowlist per agent. Non-GET requests need approval by default. |
| `codemode` | pi-durable codemode (QuickJS sandbox; `RemoteCodemodeSandbox` on Cloudflare) that can call the agent's other tools. |
| `read_file`, `note_file`, `present_files`, `delete_file`, `list_files` | Files kept in its folder: everything the owner sends it, kept on its own (§14). Not in the cloud yet. |
| `save_skill(name, description, body)` | Writes `skills/<name>/SKILL.md` in the agent's folder, so "remember how to do this" becomes a skill. Only from the owner's conversation or a run. The owner sees the new file as a diff with Keep / Undo, and the definition's git history records it (§2). |
| MCP tools | From remote MCP servers in the definition. |
| `apple_*`, `shortcuts_run` | Apple apps on the user's Mac (§4.1). Local agents directly; cloud agents through the Mac Bridge (§10). |
| `mac_*` (later, Mac Bridge) | Local tools when the Mac is online (§10). |

> **Since 27 §5 (built on the Mac 2026-11-18; 27 is a draft, not yet confirmed):** on the Mac, `automate`,
> `list_automations`, `change_automation` and `cancel_automation` replace the agent's `schedule`, `watch`,
> `list_schedules` and `cancel_schedule`. The cloud keeps `schedule` and `watch` for now (27 §10).

Actions that change something return a **result card** with Undo (§4.2).

### 4.1 Apple apps as tools (native bridge)

Agents that live on a Mac should work with the user's own data in Apple's apps. The engine is Node and can't use Apple frameworks, so **the Mac app serves these tools**: the engine sends a reverse request (like `secrets.get`, 03-engine-protocol), and the app runs it with the user's system permissions (TCC prompts appear in Piopio, once).

| Tool group | Framework | Examples |
|---|---|---|
| `apple_reminders_*` | EventKit | list (by list, due, overdue), create, complete, reschedule, move between lists |
| `apple_calendar_*` | EventKit | events in a range, create, move, free/busy |
| `apple_contacts_*` | Contacts | find a person, read details (only fields the agent's policy allows) |
| `apple_notes_*` | AppleScript / Shortcuts | search, read, append, create |
| `apple_music_*` | MusicKit / AppleScript | play, queue, current track |
| `apple_home_*` (later) | HomeKit | scenes and accessories |
| `shortcuts_run(name, input?)` | Shortcuts | **any shortcut the user has** becomes a tool. Allowed shortcuts are listed in the agent definition (`tools.shortcuts`). |

- **NB1** Opt-in per agent and per tool group in the definition (`tools.apple: ["reminders", "calendar"]`). Reading is allowed by default; changes follow the agent's approval policy (§9).
- **NB2** Local agents reach the tools while the app is running. In background mode with the app closed, the tools answer "Piopio isn't open" (or the app relaunches as a login item helper, later).
- **NB3** Cloud agents reach the same tools through the Mac Bridge (§10) while the Mac is online.
- **NB4** Build and Chat can use the same bridge later (for example, "add a reminder for this TODO").
- **NB5** (4.5) The tools, by group:
  - Reminders: `apple_reminders_lists`, `_list` (open, due, overdue, completed), `_create`, `_complete`, `_update`.
  - Calendar: `apple_calendar_calendars`, `_events` (free when empty), `_create`, `_update`.
  - Contacts: `apple_contacts_find` (read only).
  - Notes: `apple_notes_search`, `_read`, `_create`, `_append`.
  - Music: `apple_music_now`, `_play`, `_control`.
  - Shortcuts: `shortcuts_run`, only the shortcuts listed in `tools.shortcuts`, which the prompt also names.

  The app answers each change with a card and the call that reverses it (delete what was created, put back the previous values or the note's earlier body), and Undo sends that call. Notes and Music go through AppleScript with the strings passed as arguments; Shortcuts through `/usr/bin/shortcuts run`. Release builds sign the app with the Calendars, Contacts and Apple Events entitlements (`apps/mac/App/Piopio.entitlements`).

### 4.2 Result cards and Undo

Agents act on the user's behalf, so every action that changes something shows **what changed** and can be **undone**.

- **RC1** Tools return a typed result card, not just text: a reminder/event card (the item, with the change shown as "Due Tue 11:00 → Wed 11:00"), a message-sent card, a link card, a file card. Cards render natively in the in-app chat, the Inbox, notifications and the menu bar extra.
- **RC2** Each change records how to reverse it (the previous values, or the created item's id). The card's **Undo** reverts it, within a time window (default 24 h) and only while the item hasn't changed since. Undo is a tool call of its own, logged in Runs.
- **RC3** Cards can be acted on in place when it's safe (tick a reminder, open, copy, share). Larger edits go back through the agent ("Ask Cobot to change this").
- **RC4** The Inbox's "Proposed actions" card (docs/design 4d) uses the same card types before approval; after approval it becomes the result card with Undo.
- **RC5** Undo is the counterpart of permissive approval modes: agents can act without asking for low-risk changes because every change is visible and reversible.

## 5. Channels (v1: In-app, Telegram, WhatsApp)

> **Since 30 (decided 2026-11-19):** Telegram, WhatsApp, Slack and the rest are add-ons: extra ways an agent can
> reach you or other people, not the way you use Piopio away from the Mac. They come any time after K1 (30 §10).

### 5.1 Common adapter interface

> **Replaced by 63 §4 (built 2026-12-27):** the interface and the path of a message are there, and Telegram uses them
> on the Mac, on a server and in the cloud. What follows is the first sketch.

```ts
interface ChannelAdapter {
  id: "inapp" | "telegram" | "whatsapp";
  verify(req): Promise<boolean>;                    // webhook signature
  parse(req): Promise<InboundMessage[]>;            // text, media, buttons, sender id
  send(to, OutboundMessage): Promise<DeliveryReceipt>;
  capabilities: { buttons; media; typing; edits; maxTextLength; proactiveWindow? };
}
```
- **CH1** Inbound flow: webhook → verify → `RegistryDO` resolves `(channel, botId/phoneId)` → agent, and `(channel, senderId)` → contact → `AgentDO.submit(person:<id>, input, whenBusy:"followUp", requestId = channel message id)`. Idempotent, because platforms retry webhooks.
- **CH2** Outbound: long replies are split to fit channel limits. Markdown is converted per channel. Typing indicators are sent while generating (Telegram `sendChatAction`, WhatsApp typing indicator where available).
- **CH3** Media: inbound images/voice/docs are stored in R2 and passed as attachments. Voice notes are transcribed (OpenRouter audio-capable model or a configured STT). Images go to vision models.
  42 §6 and §8 (decided 2026-11-23, not built) would change this: a voice note is transcribed on the Mac and given to the agent as your message, and the audio isn't kept.
- **CH4** Unknown senders: per `policies.unknownSenders`. With `ask_owner`, the owner gets "Unknown +34… wrote 'hi', allow?" with buttons.

### 5.2 Telegram
- One **bot per agent** (via @BotFather). The user pastes the token. Piopio calls `setWebhook` with a secret token.
- Supports inline keyboards (used for approvals and quick replies), edits (live-updating a message while streaming is optional and rate-limited), and groups (later).
- **The recommended primary proactive channel** (no messaging window restrictions).

> **Since 19 CH-T0 (built 2026-11-10):** the webhook is the cloud's. On the Mac the engine polls Telegram
> (`getUpdates`) for each local agent's bot while the Mac is awake, so no webhook or public address is needed.
> **Since 63 CN-0 (built 2026-12-27):** a question's answers are buttons, and so are Allow and Deny once the owner
> writes `/approve telegram on` in the agent's chat in Piopio.

### 5.3 WhatsApp (official Cloud API)
- Requires a Meta developer app, a WhatsApp Business account, and a dedicated phone number. Piopio provides a **guided setup checklist** (and validates each step with a test call).
- One Meta app webhook → `/v1/channels/whatsapp`, routed by `phone_number_id`. Each number maps to one agent.
- **v1: one WhatsApp number → one "front" agent** (marked `"whatsappFront": true` in Settings › Agents). The front agent reaches the other agents through agent-to-agent (`ask_agent` / `tell_agent`) and answers on their behalf. Other agents are reached directly on Telegram or in-app. The data model already allows several numbers, so "number per agent" can be enabled later without migration.
- **24-hour customer service window:** free-form messages only within 24 h of the person's last message. Outside it, proactive messages MUST use an **approved template**. Piopio ships a generic utility template to register ("{{agent}} has an update for you. Reply to see it."). Proactive sends outside the window send the template, and the actual content is delivered when the person replies.
- Interactive reply buttons (max 3) are used for approvals.

### 5.4 In-app
- The Agents mode chat view. Talking as the owner goes to `person:owner`. It also shows run logs and agent-to-agent traffic.
- Works for both local (dev) and cloud (deployed) agents.

### 5.5 Later
> 63 specifies Slack, Microsoft Teams and Discord (not built), on one layer shared by every channel, which is built.

Email (Cloudflare Email Routing in, Email Workers/Resend out), Slack, Discord, SMS (Twilio), iMessage (Mac Bridge only), Telegram/WhatsApp **groups**.

## 6. Proactivity & scheduling

> 27 (a draft of 2026-11-18, built on the Mac: A1–A2 2026-11-18; not yet confirmed) moves schedules, the heartbeat,
> triggers, reminders and watches out of the agent into automations, objects of their own that run as an agent or as
> Piopio. PR4 and PR5 stay with the agent.

- **PR1** **Schedules:** cron + timezone, defined in the definition or created by the agent at runtime. Each fire creates a `run:<id>` conversation with the prompt + relevant memory. The run may call `send_message`, or decide not to (it records "nothing to report").
- **PR2** **Heartbeat:** optional periodic wake during active hours, with the heartbeat prompt plus a digest of recent activity. Cost-capped (skipped when the budget is above 80%).
- **PR3** **Triggers:** generic webhook endpoint per trigger (HMAC-signed URL). The payload is templated into a prompt and runs as a `run`. Later: RSS, email-in, calendar. Locally: `POST http://127.0.0.1:47615/hooks/<agentId>/<triggerId>/<token>`, where the token is an HMAC of agent and trigger under a key in the engine's home. The body (≤ 1 MB) replaces `{{body}}`; an `Idempotency-Key` or `X-Delivery-Id` header makes a retry the same run. Reaching it from the internet needs a tunnel (optional, the user's own).
- **PR4** **Quiet hours:** outbound messages during quiet hours are queued and delivered at the end of quiet hours, unless the agent marks them `urgent` **and** the policy allows urgent sends (`policies.urgentBypassesQuiet`). Times are in the agent's `timezone` (default: the Mac's).
- **PR5** **Outbound limits:** per-day cap per contact (`maxOutboundPerContactPerDay`) and globally (`maxOutboundPerDay`). When hit, messages are queued until the next day and the owner gets one notice that day.
- **PR6** Durable implementation: schedules are pi-durable tasks (`defineTask` + `runtime.sleepUntil`). The cloud uses `PiHarness` alarm projection, and alarms are at-least-once, so every run is idempotent (keyed by `scheduleId + fireTime`). A run's end is durable too (2026-11-26, `runtime/src/agents/settled.ts`): the run's record and a `piopio.settled` task are made in one commit; the task submits the prompt with pi-durable's `notify` pointing at itself, sleeps on `SubmissionSettled`, and reports the outcome when it comes. No process waits for the answer, and a run cut by a restart ends with its real outcome (before, a resumed run was marked done whatever happened). A message from another agent (§7) is answered the same way, so its reply goes back after a restart. A person's turn has its follow-up too (2026-11-26): pi-durable's `afterRun` hook starts a background task, `piopio.turn-end`, that hands the answer to the host to deliver (a channel), keeps what was said and answered in memory, and checks the budget. It was the chat view's job on the Mac and a separate wait in the cloud; now it is the agent's, in both, and a turn whose answer comes after a restart gets it. A turn that fails or is stopped has no follow-up.
- **PR7** **Background work reports back in the chat.** When the owner asks for something long, the agent can start it as a run (`schedule` with `when: "now"`), say so ("I'm collecting the sources in the background"), and keep talking. When the run ends, its result arrives as a new message in the owner's conversation, with its files as cards (UI9). It also sets the unread dot and goes to the Inbox, as well as showing in Runs.

## 7. Agent-to-agent

- **AA1** **Addressing:** agents call each other by id/slug. Permission is explicit: A may contact B only if B is in A's `tools.agents` **and** B accepts A (B's `acceptFrom`, default: all of the owner's agents).
- **AA2** **`ask_agent`**: A creates a durable task that sends a message to B's `agent:<A>` conversation (DO-to-DO RPC in the cloud; in-process locally), then waits (`waiting` status) for B's reply, which resolves the task and returns the reply to A's tool call. A timeout (default 10 min) returns a "no reply yet" result, and the late reply arrives as a follow-up. As built: the tool call itself parks (pi-durable's tool park) on the signal `piopio.agent-replied`, keyed by the ask, with the timeout as its deadline, so no process waits and a restart leaves it waiting. B's reply is stored in A's log and its delivery signals A's call; a call that is over (timed out, or cut off) refuses the signal, and the reply then arrives as the follow-up. Stopping A's turn drops the question, so a later reply starts nothing.
- **AA3** **`tell_agent`**: fire-and-forget. B processes it like any input and may reply with its own `tell_agent`.
- **AA4** **Loop guards:** every agent message carries `{traceId, hop}`. `hop > 4` is rejected. Per-pair rate limit (default 30/hour). A shared trace budget ($ cap per traceId, default $0.50).
- **AA5** **Visibility:** the app shows agent-to-agent traffic as `agent_msg` items in both agents, plus a **trace view** (a tree of hops with cost) for any conversation that triggered delegation.
- **AA6** **Shared memory:** none by default. An agent can expose read-only memory partitions to specific peers (`shareMemory: {agt_x: ["shared"]}`).
- **AA7** Local ↔ cloud: in v1, both agents must be in the same engine (both local or both cloud).
  30 §4 (decided 2026-11-19; K5, not built) would change this: a cloud agent asks a Mac agent through the Mac.
- **AA8** (4.6) Locally the engine routes messages in-process between agents' runtimes; each agent keeps a log of what it sent and answered, and the trace view joins them. A message nested in a trace that B's conversation with A is still answering (A asks B, B asks A, A asks B again) goes to a side conversation, so it doesn't wait behind itself. In an agent's conversation with another agent, memory tools use only the `shared` partition. Policies `agentMessagesPerHour` and `traceBudgetUsd` change the AA4 defaults; contacts can't make an agent reach other agents (AS2).
- **Later:** **rooms**: a multi-agent conversation the owner can watch and join (and a Telegram group with several agent bots).

> **Since 26: decided with the user 2026-11-17 (26 CL12).** 26 CL8 makes asking an agent the one bridge: the agent answers from
> its own conversation and doesn't become part of the work. Against that rule:
> - **`ask_agent` stays** as built (AA2), with the guards of AA4.
> - **`tell_agent` stays for notices only** ("the report is ready", "the owner is travelling this week"), not for handing
>   one agent work to do for another. Work you want done goes to a project conversation with Piopio, or to an agent
>   by talking to it yourself.
> - **The WhatsApp front agent (5.3) answers itself and asks;** it may `ask_agent` the others, but it doesn't
>   dispatch their work.
> - **Agent boards (12.1) go:** a board of tasks is a project's (26 §5), and agents never join a project (CL2).
> - **Rooms** stay in Later, as a conversation you watch, not as a way to split work.

## 8. Memory

- **ME1** A memory item is `{id, partition, text, source: {conversationId, itemId}, createdBy: agent|user, at, expiresAt?}`.
- **ME2** Retrieval goes through the memory provider (07-shared §5.1). Each partition is its own bank (`<agent>/owner`, `<agent>/shared`, `<agent>/contacts/<id>`), so a contact's memory can't leak into another's (AS2): isolation comes from the storage, not from filtering. Each turn's system section gets the most relevant memory within a token budget (`recall` over the conversation's banks), plus the provider's standing answers when it has them. The rest is reachable through the `recall` tool. With the built-in provider, retrieval is recency + keyword. With Hindsight, it is semantic, keyword, graph and time.
  **Since 38 R3 (built 2026-11-22):** what a message recalls no longer goes in the system section. `AgentCore` writes it as an entry of its own just before the message, and the `agent-memory` section keeps only how to use memory and the pinned records.
- **ME2a** What gets retained: the owner's and contacts' messages, and the agent's final answers and run outcomes (schedules, triggers). Tool output is not retained. Retaining happens after the turn and never delays the reply. A provider's extracted facts appear in the memory view as "learned", with their source message; deleting one forgets it.
- **ME2b** Cloud agents need a provider reachable from Cloudflare: the built-in one (Durable Object SQLite) or a remote Hindsight URL. A local Hindsight daemon only serves local agents. Moving an agent to the cloud with Hindsight local asks to export its banks, or to switch providers.
- **ME3** The app's memory view per agent: browse by partition, edit, delete, pin. Each item shows where it came from.

## 9. Approvals & safety

- **AS1** Tools/actions matched by `policies.requireApproval` pause in a `pending_approval` state (our own extension, since PiHarness has no approval step). The approval request goes to:
  1. the app, if connected (notification + inline card; in the agent's conversation the card is the asking card of 12 "How a conversation asks", 2026-12-10), and
  2. the **owner's preferred channel** (Telegram inline buttons / WhatsApp reply buttons: Approve / Deny).
  The first answer wins. Approval tokens are single-use and expire (default 24 h → denied).
  Locally (4.4) pi-durable's `beforeTool` hook parks the call (pi's gate: it sleeps on the signal `piopio.approval-decided`, keyed by the approval, with the 24 hours as its deadline), so no process waits and nothing counts as cut off when the engine restarts. The decision lives in the agent's state doc and is written in the same commit that delivers the signal; the woken call runs its hooks again and finds it, so a request answered after an engine restart still runs. Stopping the turn cancels the request. A tool that asks in the middle of its own call (the browser's site approval, 22 W3) parks the same way (2026-11-25): the app refuses to act before it asks, so the tool returns pi-durable's `sleep` on the same signal and runs again from the top when the owner answers. Rules are `tool` or `tool:qualifier`: `to_owner`, `to_non_owner`, `to:<contactId>`, an HTTP method, or `*`; and `mcp:<server>:<tool>`. The owner can approve as asked or with edited arguments, deny with a reason, or tick "Always allow …" (kept per agent: messages to one person, one tool, one HTTP method).
- **AS2** What a conversation can make the agent do depends on who it's with (`runtime/agents/safety.ts` `refusalFor`):
  - **The owner**, and the agent's automatic runs (which act for the owner): everything the agent has, under AS1.
  - **A contact**: an allowlist only (`CONTACT_TOOLS`): talk, their own memory, the public web (`web_search`,
    `web_fetch`), `send_message` to that contact or the owner, `ask_owner`, visuals. Connected apps, Apple apps,
    files, the browser, Shortcuts, other agents and anything that sets up a later run (reminders, watches,
    automations) are refused, and so is any tool added later until it's put on the list. A reminder or watch a
    contact made before this (2026-12-12) never fires: runs act for the owner.
  - **Another of the owner's agents** (`ask_agent`, CL8): this agent's own tools, under AS1, except those that set
    up a later run or change the agent (`PEER_REFUSED`), and `send_message` to the owner only.
- **AS3** **Budget:** a monthly $ cap per agent. At 80% the owner is notified. At 100% the agent replies with a canned "I'm out of budget" and stops runs, and the owner can raise the cap from the app or the channel.
- **AS4** **Kill switch:** "Pause agent" (app or `/pause` from the owner on any channel) stops all runs and outbound immediately. Paused, fires are recorded as skipped runs, messages wait in the outbox, and people's messages are kept without a turn; `/resume` or the app's Resume starts it again and releases what was held.

- **AS5** **Rules in plain language.** The approval rules show as sentences in two lists per agent, **Always ask** and **Allow without asking** (the "Always allow …" choices from AS1 land in the second). The pattern rules read as sentences ("Messages to anyone but you", "Web requests that send data"). The owner can add a rule as a sentence ("Purchases over $50", "Emails to dana@acme.com"):
  - The Builder turns it into a pattern rule when one fits, and shows the pattern.
  - Otherwise it stays a **judged rule**. Before each tool call that changes something, the agent's utility model checks the call against the judged rules. A match pauses the call as in AS1, and the card says which rule matched. Its verdicts are cached per tool and argument shape.
  - Pattern rules and the deny-list are always checked first. A judged rule can make an agent ask more, never less: "Allow without asking" only takes pattern rules.

## 10. Mac Bridge (later)
While the Mac is online, the Local Engine keeps a WebSocket open to the Cloud Engine and registers **bridge tools**: the Apple app tools of §4.1 (served by the Mac app), `mac_files`, `mac_imessage_send`, and `mac_shell` with mandatory approval. Cloud agents see these tools only while the bridge is connected. Otherwise the tool returns "Mac offline". The agent header says where an agent runs ("Cloud", "This Mac", or another of the user's Macs once multi-Mac exists).

> 30 §5 (decided 2026-11-19; K5, not built) would change this: when the Mac is off or asleep, the bridge's tools stay
> listed with `needs your Mac`, and a call returns at once with that.

## 11. Lifecycle: author → test → deploy

> **Since 30 CT1 and §13 (decided 2026-11-19, K1 built the same day):** new agents start on this Mac and run there;
> an agent isn't a local test copy waiting for a deploy. The agent's header has Keep it always on, or Always on once
> it's up there, whose menu has Move to This Mac. The definition still goes up as data (`agents.deploy`). The flow
> below is the earlier design.

```
[Create] → local dev agent (Local Engine, pi-durable on Node SQLite)
   │  chat in-app (simulator) · "Simulate contact" (talk as María on WhatsApp) · run schedule now · fake clock
   ▼
[Deploy] → agents.deploy(target: cloud)
   • validates definition, uploads knowledge files to R2, pushes secrets (encrypted)
   • RegistryDO stores version N, AgentDO reconfigures (no Worker redeploy)
   • registers Telegram webhook / validates WhatsApp mapping
   ▼
[Live] cloud is source of truth for conversations/memory; app subscribes for live view
   • edit definition locally → "Deploy changes" (diff shown) · rollback to version N-1
   • "Pull state" exports conversations+memory snapshot for local debugging
```

- **LC1** A deployed agent is badged ☁︎. Local-only agents are badged 💻 and only run while the engine runs (background mode keeps them alive with the app closed).
- **LC2** Definition changes don't migrate state. Memory and conversations carry over across versions.
- **LC3** Deleting a cloud agent: unregister webhooks → wipe AgentDO storage → remove from RegistryDO → delete R2 prefix. Confirmation is required, with an export offered first.

## 12. Agents UI

> **Since 21 (D2 and D3 built 2026-11-11):** the sidebar is 21 §8's, with no Inbox row: Home's "Waiting on you" lists
> what waits. The agent page has two tabs, Chat · Setup (21 §9). Each tool is Off · Asks · Allowed, in place of
> UI1's one approval mode and its badge (21 AD6).
>
> **Since 18 §24 (built 2026-12-22):** agents are two-line contacts in the sidebar (CF36). The page is the chat under one
> slim line, with a details panel beside it in place of the tabs (CF38, CF39); the full setup opens from the panel.

- Sidebar: **Inbox** (count badge) at the top, then **Pinned** agents and the rest (status dot: live/paused/error; local/cloud badge; unread; last activity time), and Archived. Each agent has an **avatar** (generated or chosen).
- Agent page tabs: **Chat** (owner conversation) · **Conversations** (per person/agent, read-only except owner) · **Runs** (schedule/trigger/heartbeat log with outcomes and cost) · **Memory** · **Definition** (form/JSON/instructions editor + history) · **Channels** (setup wizards, health) · **Costs**.
- **Inbox** (the name stays "Inbox"): pending approvals, questions and agent messages to the owner across agents (docs/design 4d). Its count also shows as a badge in the toolbar, the menu bar extra and the Dock.
  > **Since 2026-12-13 (roadmap HL2):** a run can also put a **problem** there with `report_problem`: something wrong with its task or setup (a folder it watches that's gone, a connection that fails), apart from what it sends the owner. Only the owner's runs can (a contact's message can't fill the owner's Inbox); in a conversation the tool says to tell the person there. On Home it's a red row, "reported a problem", with **Dismiss** and **Open run**.
- **UI1 Agent header:** avatar, name, model (and fast mode), the approval mode as a badge (e.g. "Auto", "Asks first"), and where it runs (Cloud / This Mac). The header's menu switches model and mode.
- **UI2 Compact progress:** in agent conversations (and Chat), a turn's tool calls collapse into one line, "Worked 18s · 2 steps" with the tools' icons, and thinking into "Thought for 6s". Clicking expands the steps. Result cards (§4.2) stay visible. Build keeps its detailed tool cards.
- **UI3 Side by side:** open several agents (and Chat threads) in columns of the same window, each with its own composer, to watch one agent while talking to another. Columns close individually; a toolbar button collapses the extra ones. Pinned agents get keyboard shortcuts (⌥⌘1, ⌥⌘2…; ⌘1–3 stay the mode switcher).
  **Since the one sidebar (15 §1, 2026-10-25; 18):** there is no mode switcher, so the ⌘1–3 part is history.
- **UI4 Links and files:** links in messages get a preview card (title, site, image, summary) with Open / Copy / Share. A side panel lists a conversation's links and files ("3 links · 2 files").
- **UI5 Voice:** dictation in every composer (on-device speech recognition), and voice notes sent as audio and transcribed like channel voice notes (CH3). A hands-free voice mode comes later.
  42 (decided 2026-11-23, not built) is the spec for voice now: a voice note is transcribed on the Mac (42 §6) and the audio isn't kept (42 §8).
- **UI6 Quick entry to an agent:** Quick Chat (04-chat §4) can address an agent ("@Cobot remind me…"), so the request goes to that agent instead of a new thread.
- **UI7 Question cards in the transcript:** an `ask_user` question is a card in the conversation, not a sheet above the composer. It shows the question, lettered options (A, B, C…) that wrap, and a last "Something else" row that takes a typed answer. While it's open, the composer placeholder reads "Answer, or talk about something else", and typing there answers "Something else". Once answered, the card shrinks to the question and the chosen answer (as Build's S1 does). The Inbox shows open questions with the same card.
- **UI8 Sections list what exists:** the agent page's Schedules, Skills and Files sections list what the agent has. When a section is empty it says what to ask instead of showing a blank form: "No routines yet. Ask {agent} to set one up", or "No skills yet. Ask {agent} to save one". Each item opens the agent's chat with the item quoted, so you can ask for changes. Editing the raw definition stays in the Definition tab.
  **Since 27 AU12 (built on the Mac 2026-11-18; 27 is a draft, not yet confirmed):** the app says "automation", not "routine".
- **UI9 Library:** one list per agent of every file, page and link it produced, across all its conversations and runs, grouped by time (Today, This week, Earlier). Each item has Open, Reveal in Finder, Share and a link back to the message that made it. UI4's per-conversation panel is the same list, filtered to one conversation.
- **UI10 Agent color:** each agent has a tint, picked from its avatar or chosen. The tint is used for the avatar ring, the send button and the header in that agent's pages and columns, so side-by-side agents (UI3) are easy to tell apart. The rest of the app keeps the grey style (docs/design/grey).
- **UI11 Spend at a glance:** a single line in the Agents sidebar footer, such as "This month · $4.10 of $40", sums the agents' budgets (AS3). Clicking it opens Costs. It turns amber at 80%.
  **Since 34 OV1 (decided 2026-11-22, built 2026-11-23):** the page is Overview. It opens from the chart button beside Settings in the sidebar footer (OV8, 2026-11-24) and ⌘K; the sidebar shows no money.

## 12.1 Agent boards (later)

**Dropped 2026-11-17 (26 CL12):** since 26 a board belongs to a project, and agents never join one.

A **board** of tasks for agents ("Projects" in Agents): columns To do / Doing / Done, with cards assigned to an agent. The agent picks up a card as a run, keeps its checklist on the card (the Build `todo` tool), moves it, and posts the result card when done. The owner can add, reorder or reassign cards; agents can add cards for each other (agent-to-agent, §7) within their budgets.

## 12.2 Later, from the Grok Bot review

Noted on 2026-11-03 (docs/research/grok-bot.md) and not scheduled:
- **Screen panel:** when computer use lands (11-computer-use, D10), the agent page gets a live view of what the agent is driving. It shows "asleep" / "waking up…" states while nothing runs. The same panel would show a cloud sandbox later.
- **Devices:** Settings lists the Macs (and later phones) the agents can reach through the Mac Bridge (§10), each with online or last-seen status.
- **Vault for computer use:** logins and addresses the agent may type for you, and cards it fills without ever seeing them: the app types the number and the model only sees "•••• 4242". Only matters once agents fill forms. Fits the password-manager connectors (12-connectors).
- **Teach a task:** record yourself doing something (screen and input events), and the agent writes a skill (`save_skill`) from the recording for you to review.

## 13. Resolved questions (Agents)
- **AQ1** Telegram → **one bot per agent** (§5.2).
- **AQ2** WhatsApp → **one number for a single front agent** in v1 (§5.3).
- **AQ3** Identity → **one conversation per person across channels** (§3).
- **AQ4** Spaces vs Agents → **kept separate**. They share runtime code only (04-chat §3.8).

## 14. Files kept per agent (2026-11-21)

From the car-keeper trial (27 §13): an agent that keeps everything about your car has to keep the insurance policy,
the ITV report and a photo of the tyres, and find them again months later. Until now a file you sent was in that one
message only: after compaction, in a run, or the next week, the agent couldn't see it, and `files` was refused on save.

**Decisions**
- **FL1 Where.** In the agent's folder, `files/`, next to `agent.json` (`~/Piopio/Agents/coche/files/poliza.pdf`).
  Reveal in Finder shows them, and a file you drop there is the agent's too. `files/` is in the folder's
  `.gitignore`: the definition's history stays about the definition, and a 5 MB photo isn't a commit.
  Piopio's own notes on them live in `files/.piopio/`: `index.json` (each file's note, kind, size, date and who sent
  it) and what the model reads, a PDF's text or an image's sent size.
- **FL2 Kept on its own.** Every file the owner sends in the agent's chat is kept, with no tool call to forget: a
  model that has to call `keep_file` will sometimes not, and the policy is lost. The message says what it was kept
  as. Files sent by contacts stay in their conversation only: they're that person's, not the owner's (06 §8).
- **FL3 What it knows it has.** A system section lists its files (name · its note · date, newest first, up to about
  1,000 tokens, then "more: list_files"), in the owner's chat and in runs, like its automations (27 §13). Not in
  contacts' or other agents' conversations.
- **FL4 Tools** (builtin `files`, on by default for new agents; Setup › What it can use › "Keep files"):
  - `read_file(name)`: a text or PDF's text (up to about 60,000 characters, with where it was cut), an image as an
    image the model looks at.
  - `note_file(name, note?, rename?)`: what the file is ("Póliza Mapfre 2026–27"), so the list says it. Silent: no card.
  - `present_files(names)`: hands files to the owner as file cards they open, reveal or drag out (the same card as
    Build's `present_files`).
  - `delete_file(name)`: moves it to `files/.piopio/deleted/`; a card with Undo (24 h, 06 §4.2), then it goes.
  - `list_files()`: all of them, for when the section was cut.
- **FL5 In the app.** Setup › Who it is gets a **Files** row ("3 files · View", or "No files yet. Send them in its
  chat"), next to Memory. View opens a sheet: each file with its icon, name, note, size and date; Open, Reveal in
  Finder, Delete; **Add…** keeps files from disk the same way a sent one is (a PDF's text is read by the app, as for
  attachments).
- **FL6 Not yet.** Files don't go to the cloud: a cloud agent has no files tools, and moving one up says its files
  stay on this Mac (30 K1). Photos from Telegram (CH3) will land here the same way once channel media exist. Files the
  agent makes itself (a report it writes) wait for UI9's library. A PDF dropped in Finder has no text until it's sent
  or added from the app: `read_file` says so.

**As built (2026-11-21).** Runtime: `packages/runtime/src/agents/files.ts` (the tools, the section, the bridge type);
engine: `agent-file-store.ts` (the folder, `index.json`, views, deleted files), kept on submit in the owner's chat
(`AgentRuntime.keepFiles`), RPC `agents.files`, `.add`, `.note`, `.delete`; app: Setup › Who it is › Files and
`AgentFilesView` (Add…, drop, open, reveal, drag out, note, delete). The durable timeline now keeps a tool result's
details, so `present_files` shows its cards in agents' chats. Checked: scripted tests (store, a faux agent through
read, present, delete and Undo, the app's RPC) and a real-model trial on Coche (Haiku 5.5, about $0.006): the policy
PDF and a tyre photo sent in the chat were kept; it read the photo and noted it on its own; a Run now with no chat
history read the PDF to answer "replacement car?" ("No incluye", and the assistance phone); "pásame la póliza" came
back as a file card. Not checked: the Files sheet on screen, and a file from Telegram (channel media don't exist yet).
