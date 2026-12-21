# 58 · Picking up after a stop

Status: draft 2026-12-19. Every decision in §3 is proposed, to confirm. **PU-0, PU-1 and PU-2 built the same day (§11–§13).** Written after the user asked whether
work started on the Mac goes on after the Mac turns off or the connection drops. The answer (§1) was: background work
does, conversations don't. This spec closes that gap.

It builds on 02 §3.3 (background mode), 06 PR6 (agents' durable runs), 17 §4 (the Watchdog), 24 (side conversations),
27 AU9 (automations' missed fires), 38 (turn context), 52 (Continue at reset) and 56 (factories' resume). It changes the
quit alert (`PiopioApp.applicationShouldTerminate`) and what a conversation's status can be.

**The idea in one line:** a conversation that was cut off says so, and picks up where it was. On its own when nobody is
watching it, or when the cut wasn't your choice. With a Continue button when it was.

## 1. What happens today

Checked in the code on 2026-12-19.

| What was running | After a quit, crash, update or power loss | After a sleep |
|---|---|---|
| **Agents** (pi-durable) | Go on. A cut run ends with its real outcome, approvals and `ask_agent` stay parked, and schedules due meanwhile run once (06 PR6, AS2, AA2). | `WakeWatch` (`wake.ts`) runs what came due now. |
| **Automations** | A missed fire runs once. A fire cut by a crash runs again, and its key keeps it to once (27 AU9). | The same, on wake. |
| **Board tasks** | `work.resume()` watches them again, merges again a merge that was cut, and closes those whose turn ended (`work/runner.ts`). | Nothing needed. |
| **Factory jobs** | Back to the queue, first in line; the station's conversation is told to go on where it left off (`factories/runner.ts`). | Nothing needed. |
| **Your Chat and Build conversations** (pi SDK sessions) | **Stop.** What was saved stays. Nothing on disk says a turn was going, so the conversation shows as idle, with no note. | The engine is frozen, not killed, so the turn goes on, unless its model request died meanwhile (§1.1). |
| **Side conversations and subagents** | Marked `stopped` when the catalog loads (`sessions.ts`). They don't go on. | As above. |
| **Automation runs that are Piopio conversations** | **Reported as done.** `AutomationService.refresh` reads "not running, no error" and records `done`, though the run was cut. A bug. | As above. |
| **Queued messages** (follow-ups and steering waiting in a turn) | **Lost.** They live in pi's memory (`session.followUp`, `session.steer`), and Piopio's own waiting list (Setup, compaction) lives in `BuildRuntime.waiting`. | Kept. |

Quitting the app already asks: "Quitting stops them… To continue after quit, turn on background mode". With background
mode on, the engine keeps running after the app quits, so a quit stops nothing. Restart to Update waits for running
work. A Mac shutdown, a crash and a power loss stop the engine either way.

### 1.1 Connections

- **pi retries by itself.** pi's auto-retry is on by default: 3 retries with a growing wait, from 2 s. It retries
  network errors, 5xx, 429 and "overloaded". A conversation too long for the model is compacted, not retried. Piopio
  keeps pi's defaults. Each retry is a "Retrying (attempt n)" line in the transcript (`timeline/pi-sdk.ts`).
- **After the last retry the turn ends with an error.** Nothing tries again later, even once the network is back.
- **A stalled stream isn't an error.** If a model request stays open and nothing arrives, no retry starts. pi passes
  an optional `timeoutMs` to the providers' SDKs, and Piopio sets none. After 10 minutes the Watchdog's W1 puts a note
  in Needs you, and it never restarts anything. A request open across a sleep is the common case: its socket may be
  dead when the Mac wakes.

## 2. What a cut leaves on disk

pi saves each message whole when it ends (`message_end` → `SessionManager.appendMessage`). So the saved history always
ends at a whole message, and the cut leaves one of three things:

| Cut during | The last message saved | What's lost |
|---|---|---|
| The model's answer, streaming | Your message, or the last tool result | The half-written answer (it was paid for) |
| A tool call, running | The model's answer with the tool call, and no result | The result. **The tool may or may not have done its work** (a command half run, a file written, a message sent). |
| Between steps | A tool result | Nothing |

pi-ai already copes with the second case. When it builds the next request, it adds a "No result provided" error
result for every tool call that has none (`transform-messages.js`), and it skips aborted or failed answers. So a
conversation that was cut can take a new turn as it is, and no repair is needed. pi-agent-core's `agent.continue()`
continues without a new message when the last message is a user message or a tool result. `AgentSession` doesn't
expose it.

## 3. Decisions (proposed 2026-12-19, to confirm)

### Stops

| ID | Decision |
|---|---|
| PU1 | **A turn leaves a mark while it runs.** When a turn starts, the engine writes `turn` in the conversation's catalog entry: when it started, who started it (you, a parent, an automation run, the board), the tool running now, and the queued messages (PU6). When the turn ends it clears the mark. On a clean stop the engine also writes `cleanExit` with a reason (quit, update, shutdown). A mark found at startup means the turn was cut. Without `cleanExit` the cut was a crash or a power loss. |
| PU2 | **Interrupted is a status of its own,** beside working, waiting on you and idle. It's never shown as idle or as an error. At startup every conversation with a mark becomes Interrupted. Its transcript ends with one line: *"Stopped at 14:32 when the Mac turned off, while running `npm test`."* with **Continue** and **Dismiss**. The sidebar row shows it, and Home's Waiting on you lists it. |
| PU3 | **Continue goes on. It doesn't ask again.** Continue keeps everything up to the cut and starts a turn with a note in its turn context (38), not in your words: *"Piopio stopped in the middle of your last turn. `npm test` got no result and may or may not have run: check before running it again."* (or *"Your answer was cut off: go on from where it stopped."*). The transcript shows a small "Continued after the stop" line. It isn't Retry. Retry sends your message again as a new version and leaves behind what the turn did. |
| PU4 | *(Changed 2026-12-20, §16: your own conversations ask first by default; a setting makes them go on.)* **Who continues by itself.** Work nobody watches continues on its own when the engine starts: side conversations, subagents, the board's helpers, automation runs that are Piopio conversations, and `/goal` runs (factories already do). Your own conversations continue on their own when the cut wasn't your choice (a crash, a power loss, an update). They wait for Continue when it was: you quit Piopio or shut down the Mac while they worked, and PU7 asked you. |
| PU5 | **Once, and never after an action outside.** A turn continues by itself at most once. Cut a second time, it stays Interrupted, with a note where the Watchdog's notes go (its parent, or Needs you). This keeps a crash that a turn causes from looping, as pi-durable parks a task that crash-loops. A turn also stays Interrupted when the cut tool call acts outside the Mac: sending a message or email, `git push`, opening or merging a pull request, a connector's write, a purchase. It may have happened already, so a person decides. Which list of calls this is stays open (§9). A budget still applies, and the second part of a run counts against the same budget. |
| PU6 | **Queued messages survive.** The follow-ups and steering waiting in a turn, and Piopio's own waiting list, are written with the mark. Continue sends them after the continuation, in their order. Dismiss puts them back in the composer, unsent, so nothing you typed is lost and nothing goes without you. |
| PU7 | **Quitting says what will happen.** The quit alert becomes: *"2 conversations are working. They'll continue when Piopio opens again."* with **Quit**, **Stop Them and Quit** and **Cancel**. Quit leaves their marks with the reason `quit`, and they continue at the next start (PU4's "your choice" is decided here, so it continues without asking again). Stop Them and Quit stops them as today. With background mode on, nothing changes: the engine keeps running. On a Mac shutdown or logout there's no alert (macOS waits for it): they continue at the next start. |
| PU8 | **Automation runs and side conversations tell the truth.** A run whose conversation was cut is `interrupted`, not `done`. It continues under PU4 and PU5, and after a second cut it fails: *"Piopio stopped twice during this run."* A side conversation or subagent is `interrupted`, not `stopped`, and continues under PU4. Its parent hears only if it stays Interrupted. |

### Connections

| ID | Decision |
|---|---|
| PU9 | **A stalled stream is an error that pi retries.** A model request that receives nothing for 90 s after its first byte, or for 5 minutes before it (reasoning models can think a long time before they send anything), is aborted with a retryable "stalled" error, and pi's retries take over. Node's timers don't count sleep, so a request open across a sleep fails about 90 s after the wake and is retried, with no wake handling of its own. **Upstream first** (stay close to pi): an idle timeout in pi-ai's streaming, beside `timeoutMs`. Piopio's fallback is a wrapper around the engine's `fetch`. |
| PU10 | **After the retries, wait for the network.** When pi's last retry fails with a network error (no connection, DNS, a reset, a stall, a 5xx), the conversation becomes Interrupted · Offline, not failed. The engine checks the provider's host every 30 s, then less often, up to every 5 minutes, and again on wake. When the host answers, the turn continues by itself (PU3), for your conversations too: you didn't choose the drop, and nothing was cut in the middle of a tool. After an hour offline it stops checking and waits for Continue. A sign-in failure, a 4xx or an exhausted budget is a real error, as today. A plan limit goes to 52's Continue at reset. A provider that is down while others work is 29's next route, where that's built. |
| PU11 | **The engine does it, not the app.** PU1–PU10 live in the engine, so they work with the app closed (background mode) and on a Piopio Server (33) alike. The app only draws the status, the line and the buttons. |

## 4. Under the hood

As drafted; §11 says where PU-0 built it differently.

- **The mark.** `CatalogEntry.turn?: { startedAt; by: "you" | "parent" | "automation" | "board" | "goal"; tool?: { name; summary }; queued: { text; mode: "steer" | "followUp" }[]; continued?: number }`, written through `Sessions`' save, as the rest of the entry. `BuildRuntime` sets it at `start` and on `tool_execution_start`/`_end` (the tool only, not every token), and clears it when the session goes idle. Coding-agent conversations (31) get the same mark. Whether they can continue is their runtime's to say (not checked, §10), and one that can't stays Interrupted.
- **The clean exit.** `<home>/engine-exit.json`, written by `Server.stop` with the reason the app passes (`quit`, `update`, `shutdown`), and removed at startup after it has been read.
- **The startup sweep.** Where the catalog loads (`sessions.ts`, where side conversations are already reset), entries with a mark become Interrupted. Once the engine is ready (beside `work.resume()`), those PU4 lets go on continue, one at a time per project, so a dozen helpers don't start at once.
- **The continuation.** A runtime method, `continueAfterStop()`. It submits an empty-looking turn whose text is only the turn-context note (38). Upstream: a public `AgentSession.continue()` over pi-agent-core's `agent.continue()` would make that note the only addition. Proposed to pi; the note-as-message is the fallback.
- **The protocol.** `SessionSummary.status` gains `"interrupted"` with `interruption: { at; reason: "quit" | "update" | "shutdown" | "crash" | "offline"; tool?: string }`. New methods: `sessions.continue` and `sessions.dismissInterruption` (which returns the queued messages for the composer). The app's `liveStatus` gains `.interrupted`.
- **Automations.** `refresh` reads `interrupted` from `sessionState` and records it. `turnError` doesn't change.
- **Offline.** `BuildRuntime` sees `auto_retry_end` with `success: false`, classifies the error (pi-ai's retryable classes, plus "stalled"), and either ends the turn as today or sets the mark with `offline`. A small `NetworkWait` in the engine runs the checks of PU10 and is told by `WakeWatch` when the Mac wakes.

## 5. What you see

- **Sidebar:** an Interrupted conversation has the Waiting on you dot with a pause glyph, not the working spinner.
- **Transcript:** the last line is the stop, in the system line's style, with Continue and Dismiss. Continued, it
  becomes "Stopped at 14:32 · continued at 09:05".
- **Offline:** *"No connection to OpenRouter since 14:32. Piopio will go on when it's back."* with **Continue now** and
  **Stop**.
- **At startup:** no sheet and no list. Conversations that continue by themselves show as working; those that wait are
  in Waiting on you. A notification only when one of yours waits: *"2 conversations stopped when the Mac turned off."*

## 6. What this doesn't do

- **Resume a half-written answer.** The model's text is only saved when it ends (§2); a continuation writes it again.
- **Make tools safe to run twice.** It tells the model a call may have happened, and stops short of the calls that
  act outside (PU5). It doesn't undo or check them itself.
- **Keep a turn going while the Mac is off.** That's the cloud (30, 33, 55): Move to your cloud.

## 7. Phases

| Phase | Scope | Done when |
|---|---|---|
| **PU-0 · Say it** | The mark (PU1) and the clean exit; the Interrupted status, line and Continue/Dismiss (PU2, PU3); queued messages kept (PU6); automation runs reported `interrupted` (PU8's bug) | A Build session killed with `kill -9` in the middle of `npm test` opens as Interrupted, and Continue checks the tests before running them again |
| **PU-1 · Go on** | Continues by itself (PU4, PU5); side conversations and runs (PU8); the new quit alert (PU7) | A side conversation cut by a power loss finishes after the restart, and its parent gets its note |
| **PU-2 · Connections** | The stall timeout, upstream in pi-ai (PU9); waiting for the network (PU10) | A turn with Wi-Fi off for 3 minutes in the middle of an answer goes on by itself when Wi-Fi is back |

## 8. Tests

| Test | Expected |
|---|---|
| `kill -9` the engine while the model is answering | At start: Interrupted, "your answer was cut off"; Continue answers again from your message |
| `kill -9` during `npm test` | Continue's note names `npm test`; the model checks before it runs it again |
| `kill -9` during `git push` in a side conversation | It stays Interrupted; its parent gets a note; nothing runs by itself |
| A turn cut twice in a row (a tool that crashes the engine) | Continued once; the second time Interrupted, with a note |
| Two follow-ups queued, then a cut; Dismiss | Both back in the composer, unsent |
| Quit with two conversations working, background mode off, Quit | At the next start both continue without asking |
| Quit, Stop Them and Quit | At the next start both are idle, as today |
| An automation run cut by a crash | `interrupted`, then continued; its cost is the sum of both parts |
| A model stream that sends nothing for 2 minutes after its first byte | Aborted at 90 s; pi retries; one "Retrying" line |
| Wi-Fi off for 3 minutes in the middle of a turn | 3 retries fail; Interrupted · Offline; continues within 30 s of Wi-Fi coming back |
| Offline for over an hour | Stops checking; waits for Continue |
| A 401 after the retries | An error, as today; not Offline |
| The Mac sleeps for an hour while a turn streams | About 90 s after the wake: stalled, retried, the turn goes on |
| Ten interrupted helpers in one project at startup | They continue one at a time |

## 9. Open questions

- **Your own conversations after a crash or a power loss:** continue by themselves (as proposed in PU4), or always wait
  for Continue? Continuing is what you'd expect after a power cut, but it spends money while you're not there.
- **PU5's list of calls that act outside:** 47's Ask list, or a smaller one (messages, pushes, pull requests,
  purchases)?
- **The stall times (PU9):** are 90 s and 5 minutes right for the slowest reasoning models through OpenRouter? To
  measure before choosing.
- **How long to wait offline (PU10):** an hour, or until you come back to the Mac?

## 10. Checked and not checked

**Checked in the code (2026-12-19):** `Sessions`' constructor resets working side conversations and subagents to
`stopped`; a conversation's status is read only from the open runtime (`state.status`), and nothing about a running
turn is in `catalog.json`; `BuildRuntime.queue` hands follow-ups and steering to pi's memory, and `waiting` is
Piopio's own, in memory; `AutomationService.refresh` records `done` when the conversation is neither running nor in
error; `server.ts`'s wake handler covers automations, agents, the Watchdog, Telegram and the cloud, not conversations;
the quit alert and Restart to Update's wait are in `PiopioApp.swift`. In pi 1.10.0: auto-retry's defaults
(`settings-defaults.js`: on, 3 retries, 2 s base), `message_end` persistence, pi-ai's "No result provided" for tool
calls without a result, and `agent.continue()`'s conditions.

**Not checked:** whether a parent conversation is told today when its side conversation is set to `stopped`; the exact
shape of pi's retry backoff (`retryDelayMs`); whether the provider SDKs' `timeout` covers a stream after its headers;
how Claude Code and ACP runtimes behave when resumed after a cut; how long macOS waits for an app at shutdown.

## 11. As built: PU-0 (2026-12-19)

**Engine.**

- **The mark** is `<home>/turns.json`, one entry per conversation, kept by `TurnMarks` (`sessions/turn-marks.ts`), not
  a field of the catalog entry. It changes at every tool call, and `sessions.json` is written whole. `Sessions` feeds
  it every runtime's events (`openRuntime`), so one place covers Build, chats and coding agents. A mark lives while the
  status is running or waiting on you, or while messages wait in the queue. Agents and conversations on your server
  have none. It has no `by` yet (PU4 needs it, in PU-1).
- **The clean exit** is `<home>/engine-exit.json`, with the time only. `Server.stop` writes it first, and the marks
  stop changing from then on: closing conversations stops their turns, and that isn't a turn ending. The reasons are
  `quit` and `crash`. `update` and `shutdown` wait for PU7's new quit alert.
- **The sweep** runs where the catalog loads (`Sessions.recoverCut`). It sets `interrupted` on the entry, keeps the
  queued messages in `interruptedQueue` (left out of the summary), and removes both files, so each cut is reported once.
- **The continuation** is a message `[Continue] <note>` (`continuationNote`), like `[Board]` and `[Side]`. The app
  draws it as one grey line, "Continued after the stop". It doesn't go through turn context (38) and has no upstream
  `continue()`: a message is enough, since pi-ai already gives a tool call without a result an error result.
- **The queued messages** go into the new turn's own queue through `Runtime.queueAfter` (Build), as `sendWaiting`
  does. A `submit` right after the turn starts can find pi not yet streaming and start a second turn beside it: the
  first test lost the message that way. Other runtimes submit them as follow-ups.
- **Any new turn ends the interruption:** Continue, a message of yours, or Ask again. The queued messages then follow
  it, because you sent them before the stop. Only Dismiss returns them, unsent.
- **The protocol:** `SessionSummary.interrupted: Interruption { at, reason, startedAt, running, tool?, queued? }`, not
  a new `SessionStatus`. That status is the runtime's live state, and this is the catalog's. The methods are
  `sessions.continue` and `sessions.dismissInterruption` (it returns `{ queued: string[] }`).
- **Automations:** a run whose conversation is Interrupted is `failed`, with "Piopio stopped in the middle of this
  run. Continue it from its conversation.", not `done`. `interrupted` as a run status comes with PU-1.

**App.** The notice is a composer notice, not a transcript line (the design system's place for "what happened, what's
safe, two actions"). It reads "Piopio stopped in the middle of this · it stopped unexpectedly around 22:21 · “npm test”
got no result · 1 queued message kept", with Continue and Dismiss, and comes before "Your last message has no answer".
The sidebar shows the Waiting on you dot. Home lists it in Waiting on you, with the same two buttons
(`NeedsYouEntry.Kind.interrupted`), and it counts in Home's badge. Dismiss puts the queued messages in the composer,
after what you had typed. Wording is in `Interruption.swift`.

**Tests.** `engine/test/picking-up.test.ts`: a clean stop with `npm test` waiting and a message queued, then Continue
(the note names the command; the continuation, then the queued message, in that order; nothing marked afterwards);
the same without the exit file (`crash`), then Dismiss; a message of yours on an Interrupted conversation; and the
marks on their own (tool, queue, forget, read once, frozen after `stopping`). Checked in the Debug app on a throwaway
data folder made the same way: Home's row, the sidebar dot, the notice, and Continue, which sent the queued message
after the continuation.

**Left for PU-1:** continuing by itself (PU4, PU5), `by` on the mark, side conversations as Interrupted rather than
`stopped` (PU8), the quit alert (PU7), and `interrupted` as an automation run's status. All built in §12, except `by`.

## 12. As built: PU-1 (2026-12-19)

**Who goes on by itself (PU4).** Everything with a mark at startup, yours included. It turned out that "who started the
turn" (`by`) isn't needed. With the new quit alert, a turn that still has a mark is one nobody chose to stop: Stop Them
and Quit ends the turns before the engine stops, so they leave no mark. Quit means "go on later", and a crash, a power
loss or a shutdown wasn't a choice. So §9's first question is answered as proposed: your own conversations go on after a
crash or a power cut.

**What stays (PU5)** is decided by `staysAfterStop`:

- **Cut again after going on once.** The mark counts it (`continued`, set by `TurnMarks.continuing` before the turn
  starts and carried into the next cut). Your own Continue resets the count.
- **Cut while a call that acts outside was running.** `actsOutside` in `turn-marks.ts` answers §9's second question
  with a list of its own: a few commands (`git push`, `gh pr|issue|release … create|merge|comment…`, `gh api` with a
  write method, publishes, deploys, `curl`/`wget` that send data, `mail`, `osascript`), and every tool that isn't on a
  list of tools that only read or only change this Mac's files and Piopio's own state (`mail_send`, `browser_click`,
  `computer_type`, any MCP or connector tool not on the list). A call still *waiting* for its OK never ran: a turn cut
  there goes on, and asks again.

**Where a waiting one is told.** A side conversation becomes `needs_you`, and its parent gets a `[Side]` report. A
subagent's parent gets a `[Task]` report. A board helper's task gets a note (`Children.stoppedInMiddle`). Your own gets a
Mac notification (`onAttention`), besides PU-0's notice, Home row and sidebar dot. The notice says why it waits: "“git
push” may already have happened", or "stopped again after going on by itself".

**Order.** `Sessions.continueCut` runs once the engine is ready, beside `work.resume()`. Side conversations, subagents
and helpers go first, because their parents may be waiting for them, and then the rest, 1.5 s apart. That replaces §4's
"one at a time per project", which could deadlock a parent waiting on its own children.

**Side conversations and subagents (PU8)** that were working still read `stopped` while the catalog loads. They become `working` as they
go on: their watcher reattaches when they open, so they report to their parent as usual. One that waits is `needs_you`.
Children that were still *queued* stayed `stopped` at first; §14 starts them.

**Automation runs (PU8).** `interrupted` is a run status now. While the run's conversation is Interrupted, the run says
so, with a summary. When the conversation goes on, the run is `running` again, and then `done` or `failed` as usual. Its
budget keeps counting across both parts. The day's agenda shows an interrupted run as failed.

**The quit alert (PU7).** "“X” is still working" (or "waiting for you"), with "It will continue from where it stopped
when Piopio opens again" (and "ask again what it was waiting for"), and **Quit**, **Stop It/Them and Quit**, **Cancel**.
Stop aborts each conversation before the engine stops. There's no alert with background mode on, during Restart to
Update, or when the Mac is shutting down, restarting or logging out (`NSWorkspace.willPowerOffNotification`).

**Tests.** `engine/test/picking-up.test.ts` (7):

- A cut turn goes on at the next start, with the queued message after it.
- Cut again after going on once, it waits with `continued: 1`, and your Continue then goes on.
- Cut during a `git push` in a crash, it waits, and Dismiss gives the queued message back.
- Your own message ends an interruption.
- A side conversation that waits tells its parent and becomes `needs_you`.
- `actsOutside`'s cases.
- The marks, including `outside` and `continued`.

`automations.test.ts` has an interrupted run going back to running and then done.

Checked in the Debug app on a throwaway data folder:

- A crash-cut `npm test` went on by itself at startup, with the queued message after it, and Home stayed "All quiet".
- `$ sleep 60` waiting for its OK, then Quit, showed the new alert. Quit left the mark and a clean exit.
- With that mark changed to a running `git push`, the next start didn't go on, and showed the waiting notice, Home's
  badge and the dot.

**Left:** PU-2 (connections), built in §13. Queued children that never started aren't started after a restart: done in
§14.

## 13. As built: PU-2 (2026-12-19)

**A stalled stream (PU9).** `stall.ts` guards each model request through pi-ai's own `fetch` option (`StreamOptions.fetch`),
added in one place: the shared `ModelRuntime`'s `streamSimple` (`guardStreams`, in `ModelHub.ready`). So Build, chats,
agents and background work all get it. It applies only to adapters that send through `options.fetch`. Amazon Bedrock
refuses a custom fetch, so it has none. A request with no answer before **5 minutes**, or with nothing new for **3
minutes** after its first byte, fails with "No data from the model for … s …: the request timed out." That matches
pi-ai's retryable words ("timed out"), so pi's own retries take over. Node's timers don't count time asleep: a socket
left dead by a sleep fails a few minutes after the wake.

The times are longer than §3's 90 s, which answers §9's third question for now. Nothing was measured, and a false stall
costs a whole new request. 5 and 3 minutes still catch a dead socket, and they're constants to lower once the slowest
reasoning models have been timed. pi has no idle timeout and no host `fetch` in pi-coding-agent's SDK, so this sits on
the runtime. The upstream proposal is an idle timeout in pi-ai's streaming, beside `timeoutMs`.

**The words.** `describeModelError` (runtime `timeline/errors.ts`) now calls "timed out", "timeout", "connection
error/closed/lost/reset/refused", "other side closed", "terminated", ECONNRESET and EAI_AGAIN a network error. They were
"other" before, though pi already retried them.

**After the retries (PU10).** When a turn ends and its last answer failed with a network or provider error (a 5xx,
overloaded; not a key, credits, a limit or the context), the conversation is Interrupted with reason `offline`
(`Sessions.turnEnded`). Its `at` is the first drop, kept across tries. `NetworkWait` (`sessions/network-wait.ts`) then
checks the model's `baseUrl` with a HEAD request: any HTTP answer means the network is back. It waits 30 s, 1, 2 and 4
minutes, then every 5, and checks at once when the Mac wakes. Once the host answers, it Continues the conversation, with
a note that the connection dropped and the retries ran out. That's for your own conversations too: you didn't choose
the drop, and tool results are saved. An hour after the first drop it stops checking. A provider that answers but keeps
failing is tried at each step, since each try is pi's whole retry run. The 5-minute cap keeps that to about a dozen an
hour. Waiting is in memory only. After a restart an `offline` conversation goes on at startup like any cut one, unless
its hour has passed.

**What you see.** "Lost the connection to the model · since 21:28 · Piopio goes on when it's back" (after the hour:
"Piopio stopped checking"), with **Continue Now** and **Dismiss**. Home lists it as "… lost the connection". The
transcript's line reads "Continued after the connection came back". (Reworded in §15.)

**Tests.** `engine/test/connections.test.ts` (6):

- A stream cut in the middle fails with pi's retryable words, and Piopio calls it a network error.
- No answer at all fails, while a stream that keeps going or ends doesn't.
- The caller's stop still stops the request.
- `NetworkWait`: it checks, goes on once the host answers, gives up after the hour, and checks again on a wake.
- In an engine whose pi retries once, a `fetch failed` turn becomes Offline, keeps checking, and goes on with the note
  when the network is back.
- A rejected key isn't Offline.

Checked in the Debug app: an Offline conversation from two hours earlier didn't go on at startup. Home showed "lost the
connection", the notice showed "since 21:28 · Piopio stopped checking", and Continue Now went on.

**Left.** The upstream proposals to pi: an idle timeout in pi-ai, and a public `AgentSession.continue()` (§4). Measuring
the stall times on real reasoning models. 29's next route for a provider that's down.

## 14. Queued children after a restart (2026-12-19)

A side conversation or subagent still *queued* when the engine stopped (its parent already had four side conversations,
or three subagents, working) used to be set to `stopped` when the catalog loaded. Nothing started it afterwards.
Now it stays `queued`. Once `continueCut` has sent the cut ones on (they count as working again),
`Children.startQueued` starts each parent's queued children while it has room, oldest first, with the brief they were
queued with. One whose parent is gone becomes `stopped`. The same `startNext` now also starts the next child when one
finishes: it replaced two copies of that logic, one for side conversations and one for subagents.

**Test.** `engine/test/picking-up.test.ts`: four side conversations streaming and a fifth queued, then a stop. After the
restart the four wait (each cut during a push), and the fifth starts with its own brief and finishes.



## 15. From the first real trial (2026-12-19)

**What happened.** The user tried a Build session on OpenRouter (`deepseek-v4.1-flash`) and turned the Wi-Fi off. The
session file showed the request got a 429 from OpenRouter ("temporarily rate-limited upstream", the provider's shared
pool was out of capacity). That had nothing to do with the Wi-Fi. pi retried two seconds later, and the retry answered.
But the transcript still showed the failed attempt as a failure card ("The provider is rate limiting requests", with
Retry and Use another model), then a "Retrying (attempt 1)" line holding the provider's raw JSON. The turn had worked,
and the screen said it hadn't.

**Why.** When pi retries, it drops the failed attempt from the conversation (`_omitRecoveryAttempt`: a context edit, so a
reload never shows it). Piopio's live transcript kept it. Its message numbering (`m<index>`) also stayed one ahead of
the conversation's from there, which rewind, fork and Ask again depend on.

**Changes.**

- **A retried attempt leaves the transcript.** On `auto_retry_start`, the failed answer is removed (`TimelineBuilder.remove`)
  and the numbering steps back, as on a reload. One line takes its place, in plain words: "Retrying (attempt 1 of 3): The
  provider is rate limiting requests. Try again in a moment." When the last attempt fails, its card says so. The extra
  error line with the raw text is gone.
- **A passing rate limit waits too.** If the retries run out on a 429 that isn't a plan's limit, the conversation goes
  Offline, as with the network. Plans' limits are "credits", and 52's Continue at reset is for them.
- **Offline's words are neutral**, since it now covers a busy provider as well as the network: "Piopio couldn't reach the
  model · since 21:28 · Piopio goes on when it answers". Home says "is waiting for the model". The line reads "Continued
  once the model answered again", and the model's note says it "couldn't be reached".

**Tests.**

- `connections.test.ts`: a 429 that pi retries leaves one readable line and the answer, with no failure card and the same
  item ids after a restart.
- A 429 that outlasts the retries goes Offline, with one card and no second line.

**The Wi-Fi drop itself wasn't tried.** To try it, turn the Wi-Fi off *before* sending a message (or during a long
answer), wait for the retries to run out, then turn it back on.

## 16. Ask before picking up (2026-12-20)

**The change, from the user.** After a restart, Piopio *asks* in the conversation whether to continue where it left
off, and a button makes that automatic from then on. This replaces PU4's answer for your own conversations. Going on by
itself spends money while you may be away, and after a restart you may not want that conversation any more.

**The setting.** *After a restart* in Settings › This Mac: **Ask to continue** (the default) or **Continue on their own**.
In the engine it's `EngineSettings.afterRestart: "ask" | "continue"`.

**Who asks.** The startup sweep (`continueCut`) still sends on what nobody watches, whatever the setting: side
conversations, subagents, the board's helpers, factory stations, and automation runs (`Sessions.yours` tells them
apart). Your own conversations go on only with *Continue on their own*. PU5 still holds either way: a second cut, or a
call that acts outside the Mac, always asks. So does an Offline conversation past its hour. A drop while Piopio runs
(PU10) still goes on by itself: that isn't a restart.

**The question is a decision** (57 PP6, `interrupted-decisions.ts`), so Home, notifications and later the phone show it
with no code of their own. It reads "Continue where it left off?", with a line such as "It stopped while running “npm
test”, when Piopio quit. 1 queued message waits." The answers are:

- **Continue**, allowed from a glance.
- **Always Continue**, offered only where the setting is what held it. It sets *Continue on their own*, then goes on.
- **Not Now**, which dismisses it and puts any queued messages back in the composer. So it's offered from a glance only
  when nothing is queued.

Only conversations the sweep held, and Offline ones, are listed. The decisions are listed after the sweep, so the
restart announces them with a notification.

**In the conversation.** The composer notice is the same question: **Continue**, **Always Continue** (or **Not Now**
where Always doesn't apply), and ✕ for Not now. That keeps to the notice's two actions plus close. It replaces PU-0's
own Home row (`NeedsYouEntry.Kind.interrupted`), so Home doesn't show the same thing twice.

**The quit alert** follows the setting. With *Ask*: "When Piopio opens again, you can continue it from where it
stopped." With *Continue*: as PU7.

**Tests.** `picking-up.test.ts`: by default a cut conversation asks, as a decision with those answers. Always Continue
sets the setting and goes on, and then the decision is gone. The PU-1 tests set *Continue on their own*.

Checked in the Debug app:

- Home's row "“Continue where it left off?”" with Not Now and Continue.
- The notice with Continue, Always Continue and ✕.
- Always Continue went on, and Settings › This Mac then read *Continue on their own*.

## 17. The engine's log (2026-12-20)

The first real trial left only "started", "stopped" and "started" in `engine.log`. What happened had to be read from
the conversation's own file. Now the engine writes one line per step, with the conversation's title:

```
After the stop (Piopio quit): 1 conversation was cut. After a restart: Ask.
“Run the tests” asks before continuing.            (or: goes on by itself / waits for a person: <why>)
“Run the tests” continues (Continue), then 1 queued.
“Run the tests”: Not now (1 queued back to the composer).
After a restart is now Continue on their own (Always Continue).
“…”: Retrying (attempt 1 of 3): Can't reach OpenRouter. Check your internet connection.
“…” couldn't reach the model after the retries (network: fetch failed); it waits for it.
“…”: checking the model again in 30 s.
“…” continues: the model answers again.
“…”: no answer from the model for an hour; it stops checking and waits for Continue.
```

`picking-up.test.ts` and `connections.test.ts` check these lines.

## 18. Noticing the network go away (2026-12-21)

**From the second real trial.** With the Wi-Fi turned off while a request was open, nothing happened for 70 seconds,
until macOS gave up on the socket (`Request timed out.: read ETIMEDOUT`). pi then retried, and the Wi-Fi was back by
then. The retry line read well (§15), but for those 70 seconds the conversation only looked busy.

**Now** the engine looks at the Mac's interfaces every 2 s (`network-sense.ts`). No routable address on any of them
(loopback and link-local don't count; a VPN's or a ULA address does) for 5 s means the network went away. It then
**cuts every open model request** (`cutModelRequests`, through the stall guard's list of open requests). Each fails with
"The network went away on this Mac: the request timed out.", which is the network kind and words pi retries. The
retries fail at once without a network, so the conversation goes Offline about 15 s after the Wi-Fi went off, instead
of 70 s or more. When an address is back, the Offline conversations check for the model at once (`networkWait.woke()`),
and the conversation goes on. The log says "The network went away: cut 1 model request so its retries start now." and
"The network is back."

It's in the engine, so it holds with the app closed and on a server, and it needs no protocol change. It's strict on
purpose: a false "no network" would cut live requests, so any routable address counts. A caller's own stop now also
takes its request off the open list.

**Tests.** `connections.test.ts`: interfaces with and without a network, a blip shorter than the grace, down and up
once each, and cutting open requests (a waiting one and a streaming one fail with the network words; a finished one
isn't touched).

## 19. One message, not five (2026-12-21)

**From the third real trial.** With the Wi-Fi off, the conversation said the same thing five times: three "Retrying
(attempt n of 3)" lines, a failure card with Retry and Use another model, and the notice, with Continue Now, Not Now
and ✕. The card's buttons competed with the notice's, and Not Now and ✕ did the same thing.

**Now:**

- **One retry line per turn, counting on in place:** "Retrying (2 of 3): Can't reach OpenRouter." (`TimelineBuilder.update`,
  `SdkEventMapper.retryLine`). It goes when the retries end. If an answer came, the transcript keeps nothing of it (the
  engine's log does). If they ran out, the failed answer says it alone: "… Retried 3 times."
- **While it waits for the model, that failed answer is a quiet grey line with Details**, with no Retry or Use another
  model (`ItemRenderer.waitsForModel`, on in chats and Build). This applies to network, provider and rate-limit failures,
  the ones Piopio waits out. A rejected key, credits or a context that's too long keep their card.
- **The notice holds the actions:** "**Waiting for OpenRouter** · since 22:20 · goes on when it's back" (after the
  hour: "stopped checking"), with **Try Now** and ✕ (Not now). **Use Another Model** appears only when the provider
  failed, not the network: with no network, no other model would answer either. Home's decision says Try Now too.
- **Waiting when Piopio restarts:** a conversation still within its hour keeps waiting and checking, and goes on when
  the model answers, so "goes on when it's back" stays true. Before, a restart treated it like any cut conversation.

**Tests.**

- `connections.test.ts`: three retries are one line that counts on, and it's gone once the answer comes. A rate limit
  that outlasts the retries leaves one failed answer, "… Retried once.", and no lines. Waiting through a restart goes
  on when the model answers.
- `WaitingForModelTests.swift`: network, provider and rate-limit failures render as a quiet line with Details. A
  rejected key keeps its card, and so does a conversation that doesn't wait (an agent's).

