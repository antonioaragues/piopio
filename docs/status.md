# Current status — personal alpha

Updated 2026-11-19; Build and its parity items (PAR2–PAR5, PAR8) updated 2026-11-24. This is a personal-use application. Implementation milestones describe available code;
they do not establish that every provider, OS permission flow or production service has been validated.

| Area | Implemented | Acceptance still pending |
|---|---|---|
| Build | Projects/CLI sessions, tools, approvals, plans, rewind, reviews, git/worktrees, terminal, MCP, subagents, sandboxed commands, `/goal`, auto review, Claude Code/Codex tasks; background commands with drawer tabs (PAR2), the project preview (PAR3), review by an agent with Fix and Dismiss (PAR4), the project's check after edits (PAR5), Claude Code, Codex and Antigravity running sessions with Piopio's tools (PAR8). Since 2026-11-29: work on a GitHub issue and the fix loop in Act (PAR7), `piopio ask` from a script (PAR11), and a task handed off mid-turn to a side conversation (24 SD4). A real-use pass with real models on all four runners, 2026-11-24: [par-pass-2026-11-24.md](research/par-pass-2026-11-24.md) | A week of daily real-model work on Piopio; large repositories; reviewing a real pull request; real OAuth MCP and project-skill combinations; cargo inside the sandbox; the eval scenarios the pass describes |
| Chat | Streaming, attachments, branches, export, Quick Chat, New project makes a folder in ~/Piopio (AGENTS.md, shared NOTES.md), global search; since 2026-11-15 on the same engine as folder conversations (pi-coding-agent), old chats moved at start | A week of daily use; provider/web-search compatibility; a real project with several conversations; long conversation usability; moving a real set of old chats |
| Local Agents | Definitions, conversations, memory, files kept in its folder (06 §14), schedules/reminders, approvals, budgets, Mac-app abilities, peers | Real schedules across sleep/wake; permission prompts and real Mac apps; paid-model budgets and peer behavior |
| Reliability | Conservative command rules, private-address checks with DNS pinning, persistent drafts, input receipts, verified offline backup/restore | Extended failure/recovery soak and usability review with personal data |
| Distribution | Bundled engine/Node, release scripts, background engine and update infrastructure | Developer ID/notarization/Gatekeeper validation and public distribution |
| Cloud | The Worker on a real account (owner token, a real model, alarms, Telegram by webhook); K1: Settings › This Mac & cloud deploys it with one Cloudflare token, agents move up and back with memory and automations, their conversations through the Mac's engine (docs/spec/30 §13) | K1 on the account (the Worker there needs a redeploy); a real approval from a cloud agent; deploy from the app; chats and the phone app (K2–K3); real billing and long runs |

## Automated checks

`.github/workflows/checks.yml` runs TypeScript builds, type checking and scripted tests on Linux, and `swift`
(`scripts/swift-test.sh`) plus `app` (`scripts/build-app.sh`) jobs on a self-hosted Apple-silicon runner with macOS 27,
Xcode 27 and XcodeGen. The Swift jobs are skipped until a runner is registered with the `piopio-macos-27` label **and**
the repository variable `PIOPIO_SWIFT_CI=true` is set; pull requests never run them, because that runner is the personal
Mac and pull-request code is unreviewed. Registration, enabling and what CI doesn't cover: [ci.md](ci.md).

The scripted suites don't need provider keys. Live-provider and fixture-recording tests are opt-in. App smoke
tests use temporary engine data, but launch a real native window and require a logged-in macOS GUI session.

## Latest local verification

2026-11-24: the engine suite passes (435 tests, 2 expected failures, 2 opt-in skipped; `github.test.ts`'s PR-events
test is flaky under the full suite's load and passes alone), the extensions suite (57), the Swift package tests (57 and
40) and the app build. The PAR2–PAR5 and PAR8 screens were checked in the app's own captures and by driving a test
instance's window ([the pass](research/par-pass-2026-11-24.md)).

2026-11-19: the TypeScript suite passed (212 tests, 2 opt-in tests skipped), as did Swift package tests (42 tests) and
the app build. Three things only the Linux job caught are fixed: Build's commands run without the sandbox where
`sandbox-exec` can't exist (instead of refusing every command there), `packages.remove`/`update` no longer resolve a
relative local package against the wrong folder, and a git process closing its input early no longer crashes the
engine (EPIPE).
The native app builds, and `scripts/recovery-smoke.sh` verifies failed-send draft recovery, offline backup and
restore across all three areas, restored topic search, external project preservation, and duplicate-free Build
history discovery using a scripted model and scratch data. Compact Home/chat and dark agent layouts have also
been captured and inspected. This does not replace the real-provider, OS-permission or VoiceOver checks below.

## Build parity: what it doesn't do (2026-11-24)

From the real-use pass and the roadmap's PAR rows; each is "Done" in [09-roadmap.md](spec/09-roadmap.md) with these limits.

- **Background commands (PAR2):** 8 per session, the last 256 KB of output each; they stop when the session closes or
  the engine quits. A coding agent's own background commands aren't in `process_list` or the drawer.
- **Project preview (PAR3):** no "pick an element" and no dev-server launcher from `package.json` scripts. A server you
  start in Terminal asks once before it opens; servers Piopio's agent or a coding agent started open without asking.
- **Review by an agent (PAR4):** findings aren't posted to GitHub (RV4). Reviewing a pull request hasn't run against a
  real remote. A finding is marked fixed when the turn Fix started finishes, not by checking the code.
- **Diagnostics (PAR5):** the project's check, not a language server, and only for Piopio's agent (Claude Code, Codex and
  Antigravity run their own loop). A check slower than 20 s gets no baseline, so only the edited files count. A passing
  check shows nothing.
- **Coding agents (PAR8):** no agents or automations on them (A4, left for later), no computer use. Titles and
  follow-ups on Codex and Antigravity come from another provider. The shapes Codex 0.170 and Antigravity 1.5 send
  for Piopio's tools are matched as found on 2026-11-24; a new version can change them.
- **Approvals:** since 2026-11-24, commands that only read (`ls`, `cat`, `grep`, `git status`/`log`/`diff`, `cd` within
  the project) run without asking in Ask and Auto-edit, as `read` and `grep` do; everything else asks as before
  (05 AP3b).
- **Transcript:** while an answer streams in a cramped layout (the drawer and the Review panel open), its last line sits
  at the panel's edge.

## Personal acceptance checklist

Steps, pass criteria, evidence and a results table for each item: [acceptance.md](acceptance.md).

- [ ] Build: complete one real change, approve/deny commands, inspect diffs, rewind chat and files, resume after restart.
- [ ] Chat: send images/text/PDFs, edit/regenerate, switch away with a draft, reconnect after a failed send and retry once.
- [ ] A New project folder: 3+ conversations; verify they follow AGENTS.md, keep NOTES.md and read what another one noted; Continue in from a loose chat.
- [ ] Agents: run a real schedule, sleep/wake the Mac, close the window, quit with and without background mode, and inspect the next run.
- [ ] Approvals: restart/reconnect while waiting and verify that the displayed decision matches the executed action.
- [ ] Costs: compare provider billing with its stated scope; verify web/utility requests and unavailable pricing.
- [ ] Backup: restore a scratch backup with chats, topics, agent memory/definitions and Build history; inspect the retained previous folder.
- [ ] Accessibility: use keyboard and VoiceOver through composer/search/approvals; inspect narrow layouts, increased contrast and Reduce Motion.

## Boundaries

- Build policy is an approval aid. In Ask and Auto-edit, `bash` also runs in macOS's sandbox (Settings › Approvals,
  default on): an approved command can read and use the network but only write in the project, temp folders and package
  caches; `outside_project` asks. `edit`/`write` write through the same profile where commands may write (2026-11-29);
  elsewhere they ask first. Full auto, MCP servers and the terminal tab aren't sandboxed. File paths are judged where they really are (symlinks resolved), and subagents keep their parent's
  profile and tools turned off. Unknown shell syntax asks again.
- Chats run on pi-coding-agent since 2026-11-15 (spec 18 §15), each in a folder of its own with no file or command tools.
  Old chats moved once, keeping the branch they showed; their other branches stay in the old SQLite file.
- Search covers active conversation branches. It is not a source-code index or an index of every historical branch.
- Agents on this Mac cannot run while it is asleep/off. Mac-app tools need the native app and OS permissions.
- Additional request costs are recorded from this version onward. Unknown pricing is excluded, not treated as free.
  An agent's budget counts its web searches and learned-fact requests too; it's a soft cap that stops new turns
  and runs once reached.
- Background model work (titles, summaries, suggestions, commit messages, learned facts) uses the provider each
  conversation already uses (local stays local, OpenRouter uses its small model). Settings › Models can pin another
  model, Apple's on-device model, or Off. Web search sends the search words to OpenRouter. See 07-shared §1.3.
- Conversation first, phases 1–3 (spec 18): notebooks are gone; a project can have no folder; a conversation can
  become an agent (File › Turn Conversation into Agent…).
  Home is the one start, with the project and permissions in the box; Read only replaces the Chat lens (folders
  of documents start in it); a chat can continue in a project folder or move into a project without one.
- Agent definitions refuse fields that nothing runs yet (http_request, codemode, tools.mcp, WhatsApp) on save.
- The browser (spec 22 W1–W2, §14–15): a WebKit view per conversation tab, in your profile, shown in the
  conversation's Browser panel. It reads freely; clicking and typing ask per site (Settings › Browser keeps the
  answers). Passwords, codes and card details are always yours. It needs the app open. Agents have it too (W3, 2026-11-23): a Browser row in their Setup, a profile of their own unless you give them yours, acting on a new site is one of their approvals, and Watch on their page shows it.
- Cloud agents (spec 30 K1) answer and run their time automations with the Mac off. Automations that watch a folder,
  your email or a URL stay on the Mac, off, while the agent is up there. Run now, pause, approvals and the Inbox reach
  them through the Mac's engine (approvals show in Needs you, not yet in their chat); their conversations from the
  cloud come back as Markdown files, not merged into the chat.
- The rest of the cloud and the phone app remain roadmap work. The phases and what each one still needs are in
  [09-roadmap.md](spec/09-roadmap.md); what each milestone delivered, with dates, is in
  [history/milestones.md](history/milestones.md).
