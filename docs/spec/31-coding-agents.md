# 31 · Coding agents: Claude Code, Codex and Antigravity run a conversation

Status: decided 2026-11-20 from a question by the user; phases A1 (Claude Code), A2 and A3 (Antigravity CLI and Codex)
built the same day
(§10). CA11–CA14 (one tool catalog with spec 41, the agents at the same level) decided by the user 2026-11-23 as proposed, §4.1; A5 built 2026-12-01 with spec 41's MS0 (41 §14 steps 1–4). Mockups: [mockup.html](../design/agent-runtimes/mockup.html) (the idea) and
[picker.html](../design/agent-runtimes/picker.html) (the picker and chip as decided).

**The question (the user, 2026-11-20):** can Piopio use my Gemini subscription? Then: if we add the coding agents as
providers and pick one in the model picker, the composer should make clear that it's that agent running. Isn't that what
T3 Code does? And: "needing a model to then run Gemini in a task, I don't see it."

**The idea in one line:** a conversation runs on Piopio's agent (pi, with any model from your providers) or on one of
your coding agents (Claude Code, Codex, Antigravity CLI), signed in with your own plan. It's one choice, made in the
model picker. When you pick an agent, it receives your messages directly; there is no pi model in front of it.

## 1. What exists today

- **Subscriptions through pi.** pi signs in to ChatGPT and Claude Pro/Max itself (spec 10), so those plans already work
  as model providers. pi has no Google sign-in: Gemini is an API key (`google`) or Vertex.
- **Claude Code and Codex as `task` helpers** (`external-agents.ts`, 05-build AP7): Piopio's agent can hand a
  self-contained task to your `claude` or `codex` CLI, which runs unattended and returns its final answer. This needs a
  pi model to run the conversation, which is the part the user rejected.
- **The engine's `Runtime` interface** (`runtimes/runtime.ts`) is already "whatever harness backs it": Build sessions and
  chats run pi-coding-agent, agents run pi-durable.

## 2. How T3 Code does it (researched 2026-11-20)

T3 Code is "a local control plane for those agents, not a new model or a hosted coding agent". Each provider is the CLI
run as a subprocess with an adapter: Codex through `codex app-server`, Claude Code through the Claude Agent SDK,
Antigravity, Grok and others through ACP (Agent Client Protocol). The CLI's own loop and tools do the work; T3 draws the
thread, approvals and diffs. Sign-in is each CLI's own. Settings › Providers shows version, sign-in state, plan and an
on/off switch per provider, with a binary path. The picker groups models by provider; you can switch provider mid-thread
(context carries over, the old provider's tool calls stay behind). Permission modes (Supervised, Auto-accept edits,
Auto, Full access) fall back to Supervised where a provider lacks one. Sources: the T3 Code README and AGENTS.md
(github.com/pingdotgg/t3code), Flavio Copes' deep dive (Nov 2026, v0.1.9).

Where Piopio differs: T3 has no agent of its own. Piopio does (memory, connectors, browser, computer use, side
conversations, agents and automations), so the agents join it rather than replace it.

## 3. Gemini: through Antigravity CLI, not Gemini CLI

Checked on this Mac on 2026-11-20: Gemini CLI 0.27.3 signed in with Google answers every request with "This client is
no longer supported for Gemini Code Assist for individuals. To continue using Gemini, please migrate to the Antigravity
suite of products". Google stopped serving the free, Google AI Pro and Google AI Ultra tiers in Gemini CLI on
2026-06-18. The replacement is the **Antigravity CLI** (`agy`, installed with Google's script into `~/.local/bin`),
which ships an official ACP server: `agy acp` ("Any ACP client can launch Antigravity CLI"; Zed, JetBrains and Xcode use
it). It supports loading and resuming sessions, a model and thinking level picker, permission requests, elicitation
questions and steering. Sign-in is `agy` once in a terminal (or `agy acp --login`); Google Workspace accounts aren't
covered by Antigravity plans. So the Google agent is Antigravity CLI, phase A3.

## 4. Decisions

- **CA1 One choice per conversation, made in the picker.** The picker lists coding agents next to model providers. A
  row is a model inside an agent ("Opus 5.5 · Claude Code"). Picking it makes that agent run the conversation.
- **CA2 The agent is the harness.** Its own loop, tools, system prompt, settings (CLAUDE.md, its MCP servers, its
  skills) and context management. Piopio draws the transcript, asks you for approvals, keeps checkpoints and the files
  pane, and stores the transcript as its own. Piopio never reads or reuses the agent's tokens; it starts the CLI you
  installed and signed in to.
- **CA3 What runs is always visible**, without badges: the composer's model selector names the agent first
  ("Claude Code · Opus 5.5"), the placeholder says "Message Claude Code…", the toolbar subtitle reads "runs in Claude
  Code", and each answer's footer says the model and the agent.
- **CA4 Approvals go to the tray.** The agent's permission requests become Piopio's pending prompts (the composer tray,
  Needs you, notifications). Piopio's approval modes map onto the agent's own: Read only → plan (with Piopio's
  own refusals since 2026-12-22, 60 §11), Ask → default,
  Auto-edit → acceptEdits, Full auto → bypass permissions. A conversation without a project (a chat) runs in its own
  folder in Auto-edit.
- **CA5 No other provider needed.** Titles, follow-up suggestions and commit messages for a conversation on an agent are
  asked from that agent as a one-off question on its smallest model, so a Mac with only Claude Code works.
  *(§9: this holds for Claude Code only. For Antigravity CLI and Codex they come from another connected provider or
  Apple's on-device model, because ACP has no one-off question.)*
- **CA6 Plan, not spending.** Usage is shown, but an agent's reported cost isn't counted as spending (as AP7 already does
  for Claude Code tasks). Its billing line is the plan ("Claude Pro plan"). **Except on an API key** (2026-11-23): when
  Claude Code's `init` says its `apiKeySource` is a key (anything but `none` or `oauth`), what each result's
  `total_cost_usd` adds to the query's running total is spending, on that turn's answer, so budgets and limits see it.
- **CA7 Switching between Piopio's agent and a coding agent** works at any point, and since 2026-12-25 between two coding
  agents too, with a better summary and the earlier part to look up ([61](61-use-in-order.md) §5). The new runner starts from a summary of
  the conversation, shown as a line in the transcript ("Now running in Claude Code · it starts from a summary of the 14
  messages above"). Switching back before sending anything is an undo. Switching models inside the same agent keeps its
  session.
- **CA8 Piopio's own tools reach the agent through MCP** (phase A2): memory, connectors, the browser, computer use and
  earlier conversations, passed when the agent's session starts (an in-process MCP server for the Claude Agent SDK, the
  `mcpServers` of ACP's `session/new` for the others).
- **CA9 Agents and automations stay on Piopio's agent** for now. Unattended scheduled runs on a personal plan need their
  own decision (plan limits, terms, who approves at 03:00). *(Decided 2026-12-24 for automations, not agents: yes, opt-in
  and with part of the plan kept for you, [61](61-use-in-order.md) §6. Not built.)*
- **CA10 The `task` helper stays.** A conversation on Piopio's agent can still hand a task to Claude Code or Codex.
  *(Revisited by CA14, decided 2026-11-23: the helper stays, but its separate integration goes.)*

### 4.1 One tool catalog, and the agents at the same level (decided 2026-11-23 as proposed)

From a question by the user on 2026-11-23: now that spec 41 makes Piopio an MCP server, can coding agents run with
their own tools and reach everything else through Piopio? Mostly they already do (CA8). What's left is to make it
one surface instead of two, and to close the gaps the 2026-11-22 review listed (its §4.1 table: no `@agent`, no side
conversations, no automations on a coding agent).

- **CA11 One catalog, two ways in.** Piopio's tools are defined once and served over MCP through two ways in that
  differ only in who's asking and what they may touch:
  - **The conversation's way in (this spec, CA8):** the coding agent Piopio runs for a conversation. It's scoped to
    that conversation and its project, and runs with the conversation's approval mode. It gets Piopio's "hands"
    (connectors, the browser, Mac apps) because the calls are the conversation's, and their approvals go to the tray.
  - **The outside way in (spec 41):** a client Piopio didn't start, held to its grant. It gets Piopio's "work" only
    (41 PM2).

  Each tool says which way in may serve it. `tool-server.ts`, `mcp-bridge.ts` and `claude-code-tools.ts` serve both;
  the outside way in adds auth and grants (41 §10). Spec 41's PM8 stays: an agent Piopio runs only ever uses the
  conversation's way in.
- **CA12 The same tools as Piopio's agent, where they make sense.** The conversation's way in adds the extensions a
  Build session or chat already loads but coding agents don't get today:
  - `ask_agent` (`consult.ts`), so `@Agent` works in a conversation on Claude Code;
  - `side_start` / `side_send` / `side_read` / `side_stop` / `side_offer` (`tools/side.ts`), so a coding agent can
    open side conversations (24) like Piopio's agent does;
  - `automate` and its siblings (`automations/tools.ts`), always as the card you confirm (27), never a silent schedule;
  - recall from the project's memory and `NOTES.md` (14), read only, as spec 41's `recall_memory`.

  Not added: `web_search` and `web_fetch` (each agent has its own), the shell and file tools (the agent's own, CA2),
  and `task` (each agent has its own subagents). *(Since [60](60-hand-work-to-another-agent.md) HW1, 2026-12-21: they
  get `task`, only to hand work to an agent other than themselves.)*
- **CA13 The agent's own tools are guarded the agent's way.** Bash, Edit and the like run inside the agent's process,
  where Piopio's Seatbelt profile, `policy.ts`, checkpoints and the post-edit check can't wrap them. MCP doesn't change
  that. Rather than rebuild Piopio's guards around another harness, Piopio turns on the agent's own: Claude Code's
  sandbox setting, Codex's `read-only` / `workspace-write` sandbox, and whatever Antigravity CLI offers beyond its modes
  (to check). It keeps what it already does from outside: approvals through `canUseTool` and ACP permission requests
  (CA4), and project trust before loading a project's hooks and MCP servers (the 2026-11-22 security fixes; for Codex
  and Antigravity CLI, which can't be told to leave them out, the agent doesn't start over them until the project is
  trusted). It adds
  checkpoints taken before and after each turn, which only need the project's folder. The conversation's toolbar says what guards it ("runs
  in Claude Code · its sandbox"), so choosing an agent never weakens the guards silently.
- **CA14 One way to run a coding agent.** `external-agents.ts` (`claude -p` / `codex exec`, one unattended run per
  `task`) duplicates the runtimes. A `task` handed to Claude Code or Codex becomes a side conversation on that agent's
  runtime (24): same transcript, approvals in the tray, resumable, the idle shutdown of `runtime.ts`. The `task`
  helper's contract (a brief in, one answer and its cost out) doesn't change for the model that calls it.

## 5. What you see

Decided 2026-11-20 with the user on [picker.html](../design/agent-runtimes/picker.html):

- **Model picker:** one list in two parts. **Models** ("Piopio's agent runs them"), grouped by provider as before;
  **Agents** ("run the whole conversation"), one row per agent: the terminal glyph, its name, and "Opus 5.5 · Pro plan"
  (the model you chose in it, else the last you used, else its first). Clicking the row picks it; › (or →) opens its
  models at its side, the current four first and older ones folded. While searching, its matching models show under its
  row. No Models | Agents switch: with one row per agent it would hide a single line. The footer reads "Manage providers
  and agents".
- **Composer:** the chip always reads "model · who runs it" ("Haiku 5.5 · OpenRouter", "Opus 5.5 · Claude Code"), with
  the terminal glyph before an agent's model; the placeholder "Message Claude Code…"; approvals in the tray as today. A signed-out or missing agent is a composer notice ("Claude Code is signed out · nothing was sent",
  with **Open Terminal**).
- **Settings › Models:** a section "Agents on this Mac" with each agent found: version, sign-in state and plan, where it
  is. An agent that isn't installed says how to install it. Agents can be set as the default for Build and for chats.

## 6. Under the hood

- **Claude Code: the Claude Agent SDK** (`@anthropic-ai/claude-agent-sdk`, pinned to the version that matches the CLI)
  with `pathToClaudeCodeExecutable` set to the user's own `claude`, so their version and sign-in are used. One
  long-lived `query()` per open conversation in streaming-input mode: `canUseTool` → Piopio prompts, `permissionMode`,
  `setModel`, `setPermissionMode`, `interrupt`, `resume` (Claude Code keeps its own session, so reopening a conversation
  continues it), `supportedModels()` for the picker. Detection: `claude auth status` (signed in, plan) and
  `claude --version`.
- **Antigravity CLI and Codex: ACP.** One ACP client (`AcpRuntime`) for any ACP agent: `agy acp` natively, Codex
  through `codex-acp` (or `codex app-server`). Phase A3.
- **Model refs keep their shape:** `{ provider: "claude-code", id: "opus" }`. `sessions.ts` opens the agent's runtime
  when the provider is an agent; the rest of the engine sees a `Runtime`.
- **Transcript:** the runtime stores Piopio's view of the conversation (pi-shaped messages, as `TimelineBuilder` reads
  them) in its own file next to the chat sessions, with the agent's session id. Search, export and Home read it like
  any other.
- **Tool calls** keep the agent's names; Read, Write, Edit and Bash get Piopio's file, diff and terminal details.

## 7. Phases

| Phase | What | Done when |
|---|---|---|
| **A1** | Claude Code runs Build sessions and chats: picker section, composer, approvals in the tray, modes, model switch inside the agent, resume after restart, titles from the agent, Settings › Models section | A Build session on Claude Code edits a file after you allow it, and reopens after a restart with its history |
| **A2** | Piopio's tools through MCP (CA8); switching to and from an agent mid-conversation with a summary (CA7); thinking level as the agent's effort | A Claude Code conversation remembers something in Piopio's memory and switches back to Piopio's agent |
| **A3** | `AcpRuntime`: Antigravity CLI (`agy acp`) and Codex | A Build session on Antigravity CLI with your Google plan edits a file |
| **A4** | Agents and automations on a coding agent (CA9). **Left for later (2026-11-21, with the user):** an unattended run spends the plan the user codes with by day, and Piopio can't see how much is left until it fails; running a CLI on a schedule against a personal plan is the case providers are likeliest to rule out (read their terms first); and what makes agents and automations useful (memory, channels, approvals while away) already works on any model. If it's ever needed: an automation that leaves a conversation ready on the agent, for the user to start | Later |
| **A5** | One catalog (CA11–CA14): the extensions of CA12 on the conversation's way in, the agent's own sandbox on and named in the toolbar, checkpoints around each turn, `task` to Claude Code or Codex as a side conversation, `external-agents.ts` removed. Built with spec 41's MS0, which adds the outside way in to the same code | A conversation on Claude Code asks `@Agent` a question, opens a side conversation, and its edits can be undone from the checkpoint; a `task` from Piopio's agent to Codex shows as a side conversation you can open |

## 8. Open questions

- Terms: each provider's terms for driving its CLI from another app. Piopio runs the CLI the user installed and signed
  in to, as Zed and T3 Code do, and never touches its credentials. Read each provider's current terms before A3 ships.
- Plan limits: when the agent hits its plan's limit, a notice with "Use another model". Never move to credits without
  asking (spec 29).
- Notebooks' heading organizer is Piopio's own: does it keep running on a model while the conversation runs on an
  agent?
  *(Since 18 §11, 2026-11-07: notebooks and the organizer were removed, so this question no longer applies.)*
- **CA11–CA14 (decided 2026-11-23):** to check before A5: which sandbox setting the Claude Agent SDK takes and
  whether it covers Bash only or every tool; what Antigravity CLI offers besides its modes; whether a side conversation
  on a coding agent can be unattended in Ask mode, as `task` runs are today (CA14), or must ask through the tray; and
  whether coding agents find `ask_agent` and `side_*` behind their own deferred-tool search (Claude Code's ToolSearch)
  without a line in the instructions.

## 10. As built (2026-11-20)

- **A1:** `coding-agents.ts` (detection through `claude --version` and `claude auth status`, models from the SDK's
  `supportedModels()`, one-off answers), `runtimes/claude-code.ts` (the conversation), `runtimes/claude-code-fake.ts`
  (PIOPIO_FAKE_CLAUDE_CODE=1 for tests and captures). `@anthropic-ai/claude-agent-sdk` 0.3.319, matching CLI 2.1.319.
  Tried with the user's real Claude Code (Pro plan, Haiku): an approval in Ask mode, the file written once allowed, and
  the same Claude Code session continued after an engine restart.
- **Switching (CA7):** a conversation keeps its earlier parts as segments in the catalog (`runtimes/segments.ts`), each
  with its own history file; the transcript shows them in order with the switch line between them. The summary goes
  with the first message after a switch as a text attachment, "Conversation so far.md" (`runtimes/handoff.ts`, 61 §5.2). Folder sync knows earlier parts' pi files, so they don't show up as sessions
  of their own; deleting a conversation removes every part.
- **App:** the two-part picker, the chip with the glyph, the toolbar's "runs in Claude Code", Settings › Models'
  "Agents on this Mac". Captures: `PIOPIO_FAKE_CLAUDE_CODE=1`, `PIOPIO_DEMO_PROMPT_MODEL`, `PIOPIO_DEMO_SWITCH_MODEL`,
  `PIOPIO_DEMO_MODEL_QUERY`.
- **Piopio's tools (CA8, A2 done 2026-11-20):** `runtimes/claude-code-tools.ts` runs the extensions a Build session loads
  (browser, connected apps, visuals, earlier conversations, and About me in a chat) against a stand-in for pi's API and
  serves their tools as the in-process MCP server "piopio" (`mcp__piopio__<name>`); what they add to the system prompt
  is appended to Claude Code's own. They're allowed without asking Claude Code's way: they ask through the tray where
  they need to (a connector's change, acting on a site), as in Build, and their cards use Piopio's names. Tried with the
  user's real Claude Code: it loaded `search_conversations` (Claude Code defers MCP tools behind its ToolSearch) and
  found a fact in another conversation.
- **Thinking level:** Claude Code's effort is set when its session starts, so a new level ends the session and the next
  message starts it again, resumed, with that effort.
- **Not yet:** computer use for coding agents (Piopio's computer-use tools aren't engine extensions yet).

- **A3 (2026-11-20):** `acp.ts` (a JSON-RPC client over the agent's stdio; each agent's command, modes, thinking setting,
  install and sign-in; detection by starting it once in a throwaway session, cached ten minutes) and `runtimes/acp.ts`
  (the conversation). Installed on this Mac with the user's go-ahead: Antigravity CLI 1.5.13 (`agy acp`, Google's
  installer, which added `~/.local/bin` to `~/.zshrc`), Codex 0.170.0 and `@agentclientprotocol/codex-acp` 2.7.0 (the
  maintained adapter; `@zed-industries/codex-acp` is deprecated). Both report their models and thinking levels as ACP
  `configOptions`, so Piopio sets model, thinking level and mode with `session/set_config_option`. Modes: Antigravity
  plan / default / accept-edits / auto; Codex read-only / read-only / workspace-write / agent-full-access, for Read
  only / Ask / Auto-edit / Full auto. Read only also refuses an agent's writes and commands without asking,
  except commands that only read (60 §11). Plans come
  from the agents: Antigravity's `_meta.antigravity.tier` ("Google AI Pro"), Codex's `_auth/status_update` ("ChatGPT
  Plus"). Sessions reopen with `session/load`, whose replay Piopio ignores (it has the transcript); Codex warns it
  resumed on its default model before Piopio sets the recorded one again, and that stale line is dropped. Tried for
  real: a Build session on each in Ask mode wrote a file once allowed (Antigravity asked to write, Codex to run
  `printf`), and after an engine restart each remembered the file. Captures: `PIOPIO_FAKE_ACP=1`
  (`runtimes/acp-fake-agent.ts`).
- **One lifecycle (2026-11-26):** what both runtimes do the same way is `runtimes/coding-agent-runtime.ts`
  (`CodingAgentRuntime`): Piopio's copy of the transcript, the user's message going in, follow-ups waiting for the
  turn, the turn's end, a failed turn's error line, Stop, changing model, thinking and mode, and matching a run of
  Piopio's tools to the agent's call. `ClaudeCodeRuntime` and `AcpRuntime` extend it with talking to their agent.
  Asking an ACP conversation for another provider's model now says to start a new conversation too.

- **Piopio's tools in Antigravity CLI and Codex (CA8, 2026-11-20):** `tool-server.ts` serves each open conversation's
  tools on a loopback-only HTTP server at a secret address (`/mcp/<secret>`, MCP Streamable HTTP without sessions). Codex
  takes it by URL; Antigravity CLI, which can't reach HTTP, starts `mcp-bridge.js` (stdio to that address; bundled next
  to `main.js`). The agents name the tools their own ways (`mcp.piopio.search_conversations`,
  `mcp_piopio_search_conversations`) and ask permission for them; Piopio allows its own tools, which ask through the
  tray where they need to. Antigravity doesn't report an MCP tool's result, so the card shows what Piopio's tool
  answered. Tried for real: each found a fact in another conversation with `search_conversations` (Antigravity also
  read it with `read_conversation`). `PIOPIO_ACP_LOG=<folder>` keeps every ACP message for debugging.
- **The agents changed shape (found 2026-11-24, [real-use pass](../research/par-pass-2026-11-24.md)):** Codex 0.170
  with codex-acp 2.7 sends an MCP call as kind `execute` with `rawInput: { server, tool, arguments }`, and asks
  permission naming only the call; Antigravity CLI 1.5 titles one "Run mcp_piopio_<tool>". Neither was recognized, so
  each of Piopio's tools asked ("Run a command" with no detail, or "Use Run mcp_piopio_…") and its card was `bash` or
  `Run`. Now the structure (Codex) and the title without "Run " (Antigravity) are matches, and the fake agent sends
  both shapes. A command still running when the agent's turn ends (a dev server) ends as done, with what it printed and
  "Still running in Codex when its turn ended", not as a failed card with no output (F7); a turn you stop still
  fails it. Its server opens in the preview without asking (22 §6.1, F4).

- **Finishing touches (2026-11-21):**
  - **Undo:** after a switch, the session's state says who ran the conversation before (`state.handoff.from`) until the
    first message goes to the new runner, and the composer shows a notice, "Now running in Codex · it starts from a
    summary of this conversation", with **Undo** (picking that model again, which puts the earlier part back). It's
    in the composer rather than on the transcript's line, which stays plain text.
  - **Instructions:** what Piopio's tools add to the instructions (connected apps, About me, visuals) now reaches
    Antigravity CLI and Codex too: ACP's `systemPrompt` in append mode for Codex, `_meta.antigravity.systemPrompt.append`
    for Antigravity (found in its binary; both checked against the pretend agent).
  - **Deleting a chat** deletes its sessions in the agents too: Claude Code's through the SDK's `deleteSession`,
    Codex's with `session/delete` (Antigravity has no delete; its session is closed). A Build session's stay, as its pi
    file goes to the Trash: you may carry on in the agent's CLI.
  - The toolbar's file count leaves out "Conversation so far.md".
  - Checked in the app: an agent's models at the side of its row (`PIOPIO_DEMO_AGENT_MENU`, captured with
    `PIOPIO_SNAPSHOT_WINDOW=popover-last`) and the Undo notice (`PIOPIO_DEMO_SWITCH_MODEL` without a follow-up).

## 9. Not verified

- Titles and follow-ups for a conversation on Antigravity CLI or Codex come from another connected provider or Apple's
  on-device model: ACP has no one-off question (CA5 holds for Claude Code only).
