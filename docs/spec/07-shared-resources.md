# 07 — Shared resources

Resources defined once and opted in per mode, project, space or agent (decision X6).

## 1. Models

### 1.1 Providers
- **v1: OpenRouter only**, through pi-ai's provider support. One API key, stored in Keychain.
  **Since 10 §11 (P0 built 2026-10-22):** OpenRouter is one provider among several. Settings › Models connects ChatGPT, an OpenAI API key, OpenRouter, every other pi provider and custom endpoints (LiteLLM, Ollama, LM Studio); each keeps its credentials in the Keychain.
- **Later:** direct Anthropic/OpenAI/Google, local (Ollama, LM Studio), subscription logins where pi supports them, Cloudflare AI Gateway routing for cloud agents.
- The engine's `models` module abstracts providers: `{providerId, modelId}`. OpenRouter IDs (`vendor/model`) are used as-is.

### 1.2 Catalog & picker
- **MO1** Fetch the OpenRouter `/models` list on start (cached 24 h, manual refresh). Store `{id, name, context, pricing in/out/cache, supports: tools, vision, reasoning, files, audio}`.
  **Since 10 §11 and §13 (2026-10-26):** `models.list` returns the connected providers' models from pi's catalog, and OpenRouter's public list adds the ones pi lacks, cached six hours.
- **MO2** The picker (⌘M or click the model chip) offers fuzzy search, filters (tools, vision, reasoning, ≤$/Mtok), **favorites**, recents, and price + context shown inline. Models without tool support are dimmed where tools are needed (Build, Agents).
- **MO3** Thinking level control appears only for reasoning-capable models.

### 1.3 Defaults (Settings › Models)
| Slot | Used for | Suggested default |
|---|---|---|
| Build | coding sessions | a top coding model |
| Chat | threads, topics | a strong general model |
| Organizer | Space routing | a fast, cheap tool-capable model |
| Agents | agent default | a cheap capable model |
| Utility | titles, summaries, commit messages, topic summaries, suggested replies, notebook suggestions, learned facts | **Automatic**: the provider each conversation already uses |

Defaults are overridable per project, space, agent and session.

> **Since 10 §8 (2026-10-22):** Settings › Models has a default model per mode: Build, Chats and notebooks, Quick Chat, New agents. The Organizer slot went with notebooks (18 §11, 2026-11-07); the Utility row is "Background work", below.
>
> 28 (draft 2026-11-18, not built) would add to this: an Auto setting with roles (Lead, Deep, Build, Quick) on top of the defaults per mode, which stay. Background work stays as it is.

**Background work (2026-11-07).** Piopio should work well with whatever the user connected, without asking them to
configure a utility model:
- **Automatic** (the default, `settings.models.utility` unset or `"auto"`): the conversation's own provider, on its
  small model when Piopio knows one (`UTILITY_MODEL`: Haiku on OpenRouter, nano on OpenAI), else the conversation's
  model itself. A chat on a local model keeps its background work on that local model; a chat on OpenRouter uses
  OpenRouter. Work with no conversation (commit messages) uses the default model's provider. With no provider
  connected, Apple's on-device model when available.
- Settings › Models › Background work can pin a model, Apple's on-device model, or Off. An agent's `models.utility`
  (`"auto"`, `"on-device"`, `"off"` or a model id) overrides it for that agent's learned facts.
- Apple's model runs through `piopio-fm`, a helper in `Piopio.app/Contents/MacOS` that the engine starts directly
  (`PIOPIO_FM`), so it also works in background mode. Its context is about 4k tokens (input cut to 9,000 characters)
  and its quality is lower: in a 2026-11-06 test it invented a learned fact and wrote vaguer summaries. That's why
  it's an option and a last resort, not the default.
- History: on 2026-11-06 the default was briefly "Apple's model, learned facts off"; it was reverted the next day
  because it made Piopio worse for people who had connected a good provider, and the setting was hard to find.

### 1.4 Cost tracking
- **CO1** Every model call writes a ledger row (engine `catalog.db`; cloud: AgentDO, synced to the app when connected).
  **Since 34 §13 (built 2026-11-23):** the ledger is `usage.db` in the data folder, one row per request.
- **CO2** Shown per message (hover), per session header, per project/space/agent, and a global **Usage** page (by day, mode, model). CSV export.
  **Since 34 OV1 (decided 2026-11-22, built 2026-11-23):** the page is Overview, with tabs Spend and Activity (34 OV12; Setup was removed 2026-12-21). It has no sidebar row.
- **CO3** Optional global monthly budget with alerts. Agents have their own hard caps (06-agents §9).
  **Since 34 OV3 (built 2026-11-23):** this is "Piopio this month", off until you set it. At 80% it notifies once; at 100% background work waits for your yes and your own conversations keep going with a notice.

## 2. Skills
- Pi's skills format (`SKILL.md` folders). Discovered from pi's standard locations (so CLI skills just work) plus `~/Library/Application Support/Piopio/skills/`.
- Settings › Skills: list, enable per mode/project/space/agent, install from git/npm (pi packages), and create new (opens a Build session with a skill-authoring prompt).
  **As built (09 D9):** skills are read from `~/.pi/agent/skills` and enabled pi packages, with no UI to make or manage them. There is no Settings › Skills pane and no Piopio skills folder in Application Support.
- Agents bundle their enabled skills on deploy (copied into the definition bundle).

## 3. Prompt templates
- Pi prompt templates are surfaced as `/commands` in every composer. Piopio adds a small built-in set (e.g. `/summarize`, `/explain`, `/review`).

## 4. MCP servers
- **MCP1** Registry in Settings › MCP: name, transport (stdio for local only; streamable HTTP for local + cloud), command/URL, auth (header token or OAuth), enabled scopes (Build / Chat / Spaces / Agents / specific projects).
- **MCP2** Local: in Build via `createMcpExtension()`. For pi-durable runtimes (Threads/Spaces/Agents), via a Piopio MCP extension that maps MCP tools to `defineTool` (with `deferred: true` + tool-search when there are many tools).
  **Since 18 §15 (2026-11-15):** chats left pi-durable and are pi SDK sessions; only agents run on pi-durable, and Spaces are gone (18 §11).
- **MCP3** Cloud agents can only use **remote (HTTP) MCP servers**. stdio servers are flagged "local only".
- **MCP4** Tool calls from MCP servers go through the same approval policies (write-like tools ask by default in Chat/Agents).

## 5. Memory (global, Chat)
- **GM1** Opt-in "About me" memory: a user-editable markdown doc plus auto-captured facts (only when enabled, and every write is shown).
- **GM2** Injected as a system section in Threads and Spaces (configurable), never in Build unless enabled per project.
- **GM3** Agents have their own memory (06-agents §8). They can be granted read access to global memory, but it's off by default.
- **GM4** Long-term memory goes through a **memory provider** (§5.1), so a stronger engine such as Hindsight can replace the built-in one without changing Threads, Spaces or Agents.

### 5.1 Memory providers
A **memory provider** stores what conversations learn and finds it again later. `@piopio/runtime` defines one interface. The engine (local) and the Cloud Engine pick an implementation per **bank**. A bank is an isolated store: "About me", one Space, or one agent partition.

```ts
interface MemoryProvider {
  retain(bank, { content, source: { ref, itemId }, at, tags? }): Promise<{ ids }>   // learn from a message or a run
  recall(bank, query, { budgetTokens, types?, since? }): Promise<MemoryHit[]>         // ranked facts, packed to a budget
  reflect?(bank, question): Promise<{ answer, used: MemoryHit[] }>                    // an answer reasoned over the bank
  list(bank, { cursor, kind? }): Promise<Page<MemoryRecord>>                          // the memory view: every stored fact
  forget(bank, id): Promise<void>
  standing?(bank): Promise<{ question, answer, updatedAt }[]>                         // pre-computed answers (cheap system section)
}
type MemoryRecord = { id, text, kind: "fact" | "experience" | "observation" | "opinion", source?, createdBy: "agent" | "user" | "extraction", at, confidence? }
```

Every record keeps its source, and the app's memory views list it (01-product, principle 4: every memory write is visible). A provider that writes on its own, in the background (extracted facts, consolidated observations), must report those writes, through `list` or by pushing them, so the views and an Undo can show them.

| Provider | What it is | Where |
|---|---|---|
| **Built-in** (default) | Markdown doc plus records in the engine's SQLite. Retrieval is recency + keyword (FTS) with a token budget. `reflect` and `standing` are absent. | Local and cloud (Durable Object SQLite) |
| **MCP memory** (opt-in, §6.2) | Any memory system with an MCP server: its tools mapped to recall/retain/list/forget. | Wherever the server runs (local process or URL) |
| **Hindsight** (opt-in) | [vectorize-io/hindsight](https://github.com/vectorize-io/hindsight), MIT. Retain extracts facts, entities and time with an LLM. Recall merges four channels (vector, BM25, entity graph, time) and reranks them. Reflect answers over the bank. Mental models act as standing answers. One Hindsight bank per Piopio bank. | **Local:** a Hindsight daemon the engine starts and supervises (Python via `uv`, embedded Postgres with pgvector), only after the user turns it on (it downloads its runtime). **Remote:** a URL, either self-hosted or Hindsight Cloud (sends memories to Vectorize; explicit opt-in). |

- **Models:** the provider uses the user's OpenRouter key. Extraction runs on the utility model slot (07 §1.3); embeddings run locally or through OpenRouter. No other key is needed.
- **Settings › Chat › Memory:** provider (Built-in / Hindsight local / Hindsight remote URL), status, disk use, per-bank wipe and export.
  **Since 14 §7 (M3 built 2026-10-25):** memory has its own top-level section, Settings › Memory; "Settings › Chat › Memory" here, in §6's table and in MM1 is history.
- **Fallback:** if a provider is unreachable, conversations go on without memory and show a note. Nothing blocks on memory.
- **Fit, in order:** (1) **Agents** (06 §8): long-lived, many people, schedules; recall across months matters most there. (2) **About me** (GM1): facts captured across Threads. (3) **Spaces:** the curated memory doc (04-chat S8) stays the source of truth; a provider may index topic histories later, for semantic `search_space`. Build keeps AGENTS.md and pi's own conventions.
- Spike **S6** (2026-10-21, [docs/spikes/s6](../spikes/s6/README.md)) kept the built-in provider as the default. Hindsight locally: about 2 GB of opt-in download (uv, Python, wheels, models, Postgres, none of it in the signed bundle); about 300 ms recall; about $0.07 per 100 messages retained; `HINDSIGHT_API_LLM_OPENAI_COMPATIBLE_JSON_MODE=false` with OpenRouter. Each turn uses recall; reflect (about 7 s) is a tool.

## 6. Extensions
Piopio has **no plugin format of its own**. You extend it with what pi and the wider ecosystem already use, and the app makes those visible and manageable (decision AQ12):

| Kind | What it adds | Where it runs | Managed in |
|---|---|---|---|
| **MCP servers** (§4) | Tools: an API, a database, an app, a memory system | Build (through pi's MCP extension); Threads, Spaces and Agents (through the engine's MCP bridge, 04-chat 3.4) | Settings › MCP servers |
| **pi packages** (§6.1) | pi extensions (tools, hooks, commands), skills, prompt templates, themes | Extensions: Build only. Skills and prompt templates: everywhere | Settings › Extensions |
| **Memory providers** (§5.1, §6.2) | Long-term memory: the built-in one, Hindsight, or any memory system that has an MCP server | Agents, About me, later Spaces | Settings › Chat › Memory, and per agent |

Why not a Piopio plugin API: in-process plugins would run third-party code inside the engine, with access to every conversation and key. They would need a stable API we'd have to keep, and they would split the ecosystem. MCP servers run in their own processes with only what they're given, and pi packages are pi's to define. Piopio's own extensions (approvals, checkpoints, plan, todos, subagents, the Space organizer…) stay bundled, written in the runtimes' own formats.

### 6.1 pi packages (Settings › Extensions)
- **EX1** The list shows the user's packages (`~/.pi/agent/settings.json`, shared with the pi CLI) and, per project, the project's (`.pi/settings.json`, loaded only for trusted projects, 39 §2). Each package shows its source (npm, git, local), pinned version, and what it brings: extensions, skills, prompt templates, themes.
- **EX2** **Install** from an npm name, a git URL or a local folder, with pi's own package manager (`DefaultPackageManager`, the code behind `pi install`), so the CLI and the app see the same packages. **Update** and **Remove** too. Before installing, a sheet says what the package contains and that extension code runs with the user's permissions. It links the source, and nothing installs without a click.
- **EX3** **Per package, on or off**, and per resource where pi allows it. Changes reach new Build sessions; open ones offer to reload.
- **EX4** Where each resource works: **pi extensions run in Build only.** Threads, Spaces and Agents run on pi-durable, which can't load pi extensions, and stay on Piopio's own extensions (user-installable pi-durable extensions wait until that format is stable upstream). **Skills and prompt templates work everywhere**, because they are text: Chat and Agents list a package's skills (name and description in the prompt, the body read on demand) and its templates as `/commands`. Themes are ignored (Piopio has its own look).
  **Since 18 §15 (2026-11-15):** chats left pi-durable and are pi SDK sessions, and Spaces are gone (18 §11); only agents run on pi-durable.
- **EX5** Extensions with a terminal UI show "This extension has a terminal UI that Piopio can't display" (05-build). Their tools, hooks and commands still work.
- **EX6** A small catalog of recommended packages, including Piopio's own `@piopio/pi-extensions` for the CLI, links to the pi package gallery (pi.dev/packages).

### 6.2 Memory over MCP
Many memory systems already ship an MCP server (Hindsight serves one per bank). The **MCP memory provider** turns such a server into a memory provider without code for each system:
- **MM1** Settings › Chat › Memory › Add provider › "MCP server": pick a server from §4, then map its tools to the provider's operations. `recall` is required; `retain`, `list`, `forget` and `reflect` are optional. Each mapping is a tool name and an argument template, with `{bank}`, `{query}`, `{content}`, `{source}` and `{at}` placeholders. Presets fill in the mapping for servers we have tested; the first is Hindsight's (`/mcp/{bank_id}/`).
- **MM2** Banks map to whatever the server uses (a bank id, a user id, a namespace), through the `{bank}` placeholder or one server URL per bank.
- **MM3** **Transparency depends on the server.** Without a `list` tool, Piopio can't show what the server stored. The provider is then marked "limited visibility" in Settings and in the memory view, which shows the turn's retain calls instead. Without `forget`, deleting is done in the memory system itself.
- **MM4** Native adapters (Hindsight's REST API, the built-in provider) stay preferred where they exist: they have listing, editing, history and webhooks. MCP memory is the way in for everything else.

## 7. Settings map

> **As built:** this map predates the panes. The built ones (`SettingsView.swift`) are General, Models, Connectors, Chat, Memory, Approvals, Git & GitHub, MCP servers, Browser, Extensions, This Mac & cloud and Backup; there is no Build, Agents, Skills, Cloud or Advanced pane. Where each is described: General › Areas in 15 §8, Models in 10 §11–§12, Connectors in 12, Memory in 14 §7 (M3), Approvals in 05 AP5–AP6 and 39 §2, Git & GitHub in 05 §8 (G4 as built), MCP servers in §4 here, Browser in 22, Extensions in §6.1 here, This Mac & cloud › Cloud in 30 §13. [45](45-settings-architecture.md) now holds the whole list and the planned regrouping.

| Section | Contents |
|---|---|
| General | Appearance, launch at login, background mode, Quick Chat hotkey, default mode |
| Models | OpenRouter key, defaults per slot, favorites, budget |
| Build | Default approval mode, rules, editors, worktree location, checkpoint retention, git identity |
| Chat | Default tools, web search provider, attachment limits, memory |
| Agents | Cloud connection, channels credentials, default policies |
| Skills / MCP / Extensions | MCP servers (§4, with "In Chat"), pi packages (§6.1) |
| Cloud | Cloudflare account, deploy status, upgrade, rotate token, teardown |
| Advanced | Engine logs, custom engine path, data folder, export all, reset |

## 8. Onboarding (first launch)
1. Welcome → paste OpenRouter key (validated with a cheap call) → saved in Keychain.
   **Since 15 §3 (built 2026-10-25):** the welcome first asks which areas you want, and its model step is the same connect step as Settings › Models (10), not only an OpenRouter key.
2. Pick defaults (suggested models preselected).
3. "What do you want to do first?" → New thread / Add a project / Create an agent.
4. Cloud setup is **deferred** until the user deploys the first agent.
