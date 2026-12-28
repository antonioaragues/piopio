# 47 · Security model

Status: written 2026-12-12, after a security audit of 0.1.0 and the fixes that followed it (0.1.1).
It says who Piopio defends against, what it guarantees, where in the code each guarantee lives and how it's checked.
A change that touches one of these places keeps the guarantee, or changes this document in the same commit.

## 1. Who Piopio defends against

| # | Who | How they reach Piopio | Defended |
|---|---|---|---|
| T1 | **Text the model reads.** Web pages, mail, documents, repositories, MCP results, other agents, memory | Everywhere: it can steer the model (prompt injection) | Yes, first. Reading never grants anything; what the model does next goes through the guarantees below |
| T2 | **A project you didn't write** (a clone) | Its config files, scripts, symlinks and `.git` | Yes |
| T3 | **People and agents an agent talks to** | Telegram, WhatsApp, the app, `ask_agent` | Yes |
| T4 | **A command Piopio runs for the model** | Whatever it can reach from the sandbox | Yes: the sandbox is the boundary |
| T5 | **The supply chain** | Swift packages, npm dependencies, the bundled Node, CI | Yes |
| T6 | **The internet, against Piopio's cloud** | Workers, webhooks | Yes |
| T7 | **Unsandboxed programs running as you** | Piopio's data folder, the engine's token | No. macOS gives no boundary between programs of the same user. Piopio doesn't make it worse (G6) |

## 2. Guarantees

### G1 · A confined command stays confined

Build's commands, and the project scripts the engine runs by itself, run in macOS's sandbox (Seatbelt) unless the
project is in Full access or the sandbox is off (05 AP5, 39).

- Writes land only in the project (or its worktree and git folder), temporary folders and package caches. The caches
  are data folders only, never a folder of programs that something runs later (a global `bin`). `~/Library/Caches`
  is named folder by folder, never whole: the engine's compile cache, apps' waiting updates (`*.ShipIt`) and Apple's
  Python's compiled files are there too (2026-12-28).
- git's credential helpers don't run in the sandbox, so git over HTTPS is signed out there, as gh is; a push asks to
  run outside it. The rule is by name: a copy of a helper under another name still reads the Keychain. In a filtered
  project (untrusted, or its network off) and in a trial the Keychain's services are refused too, which stops that
  (39 §3); a trusted project's commands keep them, to sign with a certificate.
- Piopio's own data, sign-ins, credential files, SSH private keys and the Keychain tool are hidden (39 §1).
- Nothing confined starts a program outside the sandbox: only a short list of system services answers a confined
  command (users, logging, preferences, certificates, DNS, Xcode's), so LaunchServices (`open`), Apple Events,
  Shortcuts, the clipboard and services that act with Piopio's own permissions don't. Container runtimes' sockets are
  refused too.
- Package managers and the packages `npx` runs are cached apart for confined commands (`~/Library/Caches/Piopio/
  sandbox`): what a command leaves there only runs in the sandbox again.
- Piopio's secrets helper answers nothing when it runs inside any sandbox, wherever its binary is.
- `edit` and `write` are confined or not as decided when they were approved, never decided again from the file system
  when they run.
- The engine's own git never runs programs a repository's `.git/config` names (fsmonitor, external diff, textconv),
  and its reads (status, diff, log…) run inside the project's sandbox, where a clean filter it names stays confined.
- A write you approved outside the project lands on the file you approved, never through a symlink put there since.

Where: `packages/extensions/src/sandbox.ts` (the profile), `paths.ts` (what's hidden and protected),
`packages/engine/src/project-commands.ts` (project scripts the engine runs), `packages/engine/src/git.ts`,
`apps/mac/Sources/PiopioKit/ProcessSandbox.swift` and `SecretsHelper.swift`.

Not covered: the network on `localhost` (dev servers and tests need it; in a filtered project the ports of the usual
local proxies and code-running servers are refused, `LOCAL_REFUSED_PORTS`, but not every port), ssh-agent in an open
project (git over SSH needs it; a filtered project's commands can't reach it), other caches that hold code the user
builds later (Cargo's sources, Go's build cache), the user's own git commands (they run in their terminal).

### G2 · Text is never a control

Nothing a model, a page or a file writes acts as one of Piopio's buttons or opens a local file or app.

- Links in answers, tables, plans and viewed Markdown keep only `http`, `https` and `mailto` (`ContentLink`). The
  transcript's controls are made by the renderer (`TranscriptAction.url`), never parsed from text.
- The app parses Markdown in one place (`Inline.attributed`), and opens a URL made from text only after
  `ContentLink.allows`.
- The HTML export keeps literal web, mail and in-page links and relative paths, and pictures only from inside the page.

Where: `apps/mac/Sources/PiopioTranscript/TranscriptAction.swift`, `Styling.swift`, `packages/engine/src/export.ts`.

### G3 · A project is trusted before its setup runs or its files leave

- A project's own setup (pi's `.pi`, Claude Code's settings, MCP servers, custom subagents) loads, and its checks are
  detected, only once it's trusted, in pi's trust store or Claude Code's (`piTrust`, `Projects.piTrusted`). The engine
  decides this, whatever a client asks.
- Files Piopio reads from a project by itself (NOTES.md, playbooks) are read only from inside the project and never
  from a credential location (`readProjectFile`).
- Every decision on a path is made on where it really is, symlinks resolved one name at a time as the kernel does
  (`physical`).

Where: `packages/engine/src/project-trust.ts`, `projects.ts`, `handlers/mcp.ts`, `packages/extensions/src/paths.ts`.

- Coding agents (Claude Code, Codex, Antigravity) run their commands themselves, outside Piopio's sandbox and network
  filter, so they start only in a project whose network is open: one you trusted, or whose filter you turned off
  (`codingAgentNetworkBlocking`). They don't load a project's own setup before it's trusted: Claude Code is told to
  leave it out, and Codex and Antigravity CLI, which can't be, don't start over it (`agentSetupBlocking`; the files are
  pi-extensions `CODING_AGENT_SETUP`, which the sandbox also protects).

### G4 · An agent acts with the authority of whoever asked

- The owner, and the agent's automatic runs: everything the agent has, under its approval rules (06 AS1).
- A contact: an allowlist (06 AS2). Connected apps, Apple apps, files, the browser, Shortcuts, other agents and
  anything that runs later are refused. An automation a contact made before this never runs.
- Another of the owner's agents: this agent's tools, except what runs later or changes the agent; messages only to the
  owner.
- Every tool the agent runtime defines has an entry in one table. An agent with a tool missing from it doesn't start.

Where: `packages/runtime/src/agents/safety.ts` (`AGENT_TOOL_ACCESS`, `refusalFor`), `core.ts`, `proactive.ts`.

### G5 · What's approved is what runs

- Auto review judges only a command it sees whole; a longer one goes to you (05 AP6).
- "Always allow" never offers a shell or an interpreter given code, nor a folder at or near the home folder or the
  root.
- A read-only command is one whose every option is known not to run a program, write, follow symlinks out of the
  project or reach the network.

Where: `packages/extensions/src/policy.ts`, `review.ts`, `sandbox.ts`.

### G6 · A release build answers only to the app

- Test hooks (`PIOPIO_DEMO_*`, `PIOPIO_FAUX`, `PIOPIO_RECOVERY_REPORT`) are compiled only into Debug and local test
  builds (`PIOPIO_AUTOMATION`). A Developer ID release fails to package if their names are in the binary.
- The app and the engine launcher pass the engine no `NODE_*` variables and no helper paths from whoever started them.

Where: `apps/mac/App/Piopio/DebugAutomation.swift`, `EngineController.swift`, `apps/mac/App/EngineLauncher/main.swift`,
`scripts/release.sh`.

### G7 · Release inputs are pinned

- Swift packages build at the revisions in `apps/mac/App/Package.resolved`, checked against their tags before a release.
- The bundled Node is checked against its hash on every build, cache included.
- npm dependencies come from the lockfile; vulnerable transitive versions are overridden in `pnpm-workspace.yaml`.
- CI actions are pinned by commit, and the self-hosted Mac runner takes only `main`.

Where: `scripts/generate-project.sh`, `scripts/fetch-node.sh`, `pnpm-workspace.yaml`, `.github/workflows/checks.yml`.

## 3. How the guarantees are checked

- **Behaviour**, in each package's tests: the real Seatbelt profile run against escapes on macOS (`sandbox.test.ts`,
  `project-commands.test.ts`), contacts and agents against the access table (`runtime/test/safety.test.ts`), symlinked
  project files (`paths.test.ts`), the policy (`policy.test.ts`), project MCP before and after trust, the export, the
  engine's git against a planted `.git/config`, and Swift's link filtering (`ContentLinkTests.swift`).
- **Rules over the source** (`packages/engine/test/security-rules.test.ts`): git only through `git.ts`, NOTES.md only
  through `readProjectFile`, Markdown parsed in one place, URLs from text opened only after `ContentLink.allows`, the
  test hooks behind their compile flag.
- **At startup**: an agent with a tool that has no access rule refuses to start.
- **At release**: the hook names must not be in a Developer ID binary; Swift pins must match their tags.

## 4. Reporting a problem

See [SECURITY.md](../../SECURITY.md).
